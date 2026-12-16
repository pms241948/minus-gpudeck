// Turns Prometheus samples into the snapshot the UI renders: servers, their
// GPUs, and the processes on them. Both data sources feed this same function,
// so the simulator exercises the real label handling.

const MIB = 1024 * 1024;
const HOST_LABEL_CANDIDATES = ['Hostname', 'node', 'kubernetes_node', 'instance'];

const naturalCompare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** The label that carries the server's hostname in this data. */
export function detectHostLabel(samples, labels) {
  if (labels.host) return labels.host;
  for (const name of HOST_LABEL_CANDIDATES) {
    if (samples.some((s) => s.metric[name])) return name;
  }
  return HOST_LABEL_CANDIDATES[0];
}

/**
 * @param {object} input
 * @param {Array<{metric: object, value: [number, string]}>} input.samples  DCGM_FI_DEV_* instant vectors
 * @param {Map<string, number>} input.windowMaxUtil  GPU id -> max utilization over the idle window
 * @param {Array<{metric: object, value: [number, string]}>|null} input.processSamples  gpudeck_process_* vectors
 * @param {object} config
 */
export function buildSnapshot({ samples, windowMaxUtil, processSamples }, config) {
  const { labels, thresholds } = config;
  const hostLabel = detectHostLabel(samples, labels);
  const gpus = new Map();

  for (const { metric, value } of samples) {
    const v = Number(value[1]);
    if (!Number.isFinite(v)) continue;
    const host = metric[hostLabel] || '';
    const index = metric[labels.gpuIndex] ?? '';
    const id = metric[labels.gpuId] || `${host}/${index}`;
    let g = gpus.get(id);
    if (!g) {
      g = { id, host, index: Number(index), model: metric[labels.model] || '', values: {} };
      gpus.set(id, g);
    }
    // On Kubernetes a GPU shared by several pods reports one series per pod
    // with the same value; keeping the max collapses them into one GPU.
    const name = metric.__name__;
    g.values[name] = Math.max(g.values[name] ?? -Infinity, v);
  }

  // Processes, grouped by GPU and PID.
  const hasProcessMetrics = Array.isArray(processSamples) && processSamples.length > 0;
  const processes = [];
  const processCount = new Map();
  if (hasProcessMetrics) {
    const byKey = new Map();
    for (const { metric, value } of processSamples) {
      const key = `${metric.gpu_uuid}/${metric.pid}`;
      let p = byKey.get(key);
      if (!p) {
        p = { pid: Number(metric.pid), command: metric.command || '', user: metric.user || '', gpuId: metric.gpu_uuid || '', memUsed: null, util: null };
        byKey.set(key, p);
      }
      const v = Number(value[1]);
      if (metric.__name__ === 'gpudeck_process_gpu_memory_bytes') p.memUsed = v;
      else if (metric.__name__ === 'gpudeck_process_gpu_util_percent') p.util = v;
    }
    for (const p of byKey.values()) {
      const g = gpus.get(p.gpuId);
      p.host = g?.host || '';
      p.gpuIndex = g ? g.index : null;
      processCount.set(p.gpuId, (processCount.get(p.gpuId) || 0) + 1);
      processes.push(p);
    }
    processes.sort((a, b) => (b.memUsed ?? 0) - (a.memUsed ?? 0));
  }

  const servers = new Map();
  const summary = {
    servers: 0, gpus: 0, active: 0, idle: 0, free: 0, hot: 0,
    utilAvg: 0, memUsed: 0, memTotal: 0, power: 0, tempMax: null,
  };

  for (const g of gpus.values()) {
    const val = (n) => (Number.isFinite(g.values[n]) ? g.values[n] : null);
    const util = val('DCGM_FI_DEV_GPU_UTIL');
    const usedMiB = val('DCGM_FI_DEV_FB_USED');
    const freeMiB = val('DCGM_FI_DEV_FB_FREE');
    const reservedMiB = val('DCGM_FI_DEV_FB_RESERVED') ?? 0;
    const memUsed = usedMiB === null ? null : usedMiB * MIB;
    const memTotal = usedMiB === null || freeMiB === null ? null : (usedMiB + freeMiB + reservedMiB) * MIB;
    const temp = val('DCGM_FI_DEV_GPU_TEMP');

    const quietNow = (util ?? 0) < thresholds.idleUtil;
    const maxInWindow = windowMaxUtil.get(g.id);
    const quietInWindow = maxInWindow === undefined ? quietNow : maxInWindow < thresholds.idleUtil;
    const held = memUsed !== null && memTotal ? (memUsed / memTotal) * 100 >= thresholds.heldMemoryPercent : false;
    let state;
    if (!quietNow) state = 'active';
    // Quiet now, memory still held: idle if it has been quiet all along,
    // otherwise it is between steps of a job.
    else if (held) state = quietInWindow ? 'idle' : 'active';
    else state = 'free';

    const gpu = {
      id: g.id,
      host: g.host,
      index: g.index,
      model: g.model,
      util,
      memCopyUtil: val('DCGM_FI_DEV_MEM_COPY_UTIL'),
      memUsed,
      memTotal,
      temp,
      power: val('DCGM_FI_DEV_POWER_USAGE'),
      state,
      hot: temp !== null && temp >= thresholds.hotTemp,
      processCount: hasProcessMetrics ? processCount.get(g.id) || 0 : null,
    };

    if (!servers.has(g.host)) servers.set(g.host, { host: g.host, gpus: [] });
    servers.get(g.host).gpus.push(gpu);

    summary.gpus += 1;
    summary[state] += 1;
    if (gpu.hot) summary.hot += 1;
    summary.utilAvg += util ?? 0;
    summary.memUsed += memUsed ?? 0;
    summary.memTotal += memTotal ?? 0;
    summary.power += gpu.power ?? 0;
    if (temp !== null) summary.tempMax = Math.max(summary.tempMax ?? -Infinity, temp);
  }
  summary.utilAvg = summary.gpus ? summary.utilAvg / summary.gpus : 0;
  summary.servers = servers.size;

  const serverList = [...servers.values()].sort((a, b) => naturalCompare(a.host, b.host));
  for (const s of serverList) s.gpus.sort((a, b) => a.index - b.index);

  return { summary, servers: serverList, processes: hasProcessMetrics ? processes : null };
}
