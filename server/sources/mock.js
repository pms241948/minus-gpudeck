// Data source: the built-in simulator. Needs no GPU server, no Prometheus and
// no network, so the UI can be tried anywhere.
import { buildSnapshot } from '../model.js';
import { simulate } from '../sim.js';
import { stepFor } from './prometheus.js';

const MIB = 1024 * 1024;

/** The simulator's state as dcgm-exporter samples, in Prometheus API shape. */
export function dcgmSamples(states, t) {
  const samples = [];
  for (const g of states) {
    const base = { UUID: g.uuid, gpu: String(g.index), device: `nvidia${g.index}`, modelName: g.model, Hostname: g.host };
    const metrics = {
      DCGM_FI_DEV_GPU_UTIL: g.util,
      DCGM_FI_DEV_MEM_COPY_UTIL: g.memCopyUtil,
      DCGM_FI_DEV_FB_USED: g.memUsedMiB,
      DCGM_FI_DEV_FB_FREE: g.memFreeMiB,
      DCGM_FI_DEV_GPU_TEMP: g.temp,
      DCGM_FI_DEV_POWER_USAGE: g.power,
    };
    // On Kubernetes, dcgm-exporter repeats a GPU's series once per pod that
    // shares it. The simulator does the same so that path stays exercised.
    const owners = g.pods.length ? g.pods : [null];
    for (const [name, v] of Object.entries(metrics)) {
      for (const p of owners) {
        const metric = { __name__: name, ...base };
        if (p) Object.assign(metric, { namespace: p.namespace, pod: p.pod, container: p.container });
        samples.push({ metric, value: [t, String(v)] });
      }
    }
  }
  return samples;
}

/** The simulator's processes as minus-gpudeck process exporter samples. */
export function processSamples(states, t) {
  const samples = [];
  for (const g of states) {
    for (const p of g.processes) {
      const metric = { gpu_uuid: g.uuid, pid: String(p.pid), command: p.command, user: p.user, host: g.host };
      samples.push({ metric: { __name__: 'gpudeck_process_gpu_memory_bytes', ...metric }, value: [t, String(p.memBytes)] });
      samples.push({ metric: { __name__: 'gpudeck_process_gpu_util_percent', ...metric }, value: [t, String(Math.round(p.util))] });
    }
  }
  return samples;
}

export function createMockSource(config) {
  async function snapshot() {
    const now = Date.now() / 1000;
    const states = simulate(now);
    const windowMaxUtil = new Map();
    const windowSeconds = config.thresholds.idleWindowMinutes * 60;
    for (let t = now - windowSeconds; t <= now; t += 60) {
      for (const g of simulate(t)) {
        windowMaxUtil.set(g.uuid, Math.max(windowMaxUtil.get(g.uuid) ?? 0, g.util));
      }
    }
    return buildSnapshot(
      { samples: dcgmSamples(states, now), windowMaxUtil, processSamples: processSamples(states, now) },
      config,
    );
  }

  async function history({ gpu, host, rangeSeconds }) {
    const step = stepFor(rangeSeconds);
    const end = Math.floor(Date.now() / 1000 / step) * step;
    const start = end - rangeSeconds;
    const series = { util: [], mem: [], temp: [], power: [] };
    for (let t = start; t <= end; t += step) {
      let states = simulate(t);
      if (gpu) states = states.filter((s) => s.uuid === gpu);
      else if (host) states = states.filter((s) => s.host === host);
      if (!states.length) continue;
      const sum = (f) => states.reduce((acc, s) => acc + f(s), 0);
      series.util.push([t, sum((s) => s.util) / states.length]);
      series.mem.push([t, sum((s) => s.memUsedMiB) * MIB]);
      series.temp.push([t, Math.max(...states.map((s) => s.temp))]);
      series.power.push([t, sum((s) => s.power)]);
    }
    return { start, end, step, series };
  }

  return { type: 'mock', describe: () => 'built-in simulator', snapshot, history };
}
