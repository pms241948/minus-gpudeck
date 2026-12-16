// Data source: Prometheus (or anything that speaks its HTTP API, such as
// Thanos Query or VictoriaMetrics) holding dcgm-exporter metrics.
import { buildSnapshot, detectHostLabel } from '../model.js';

const DCGM_METRICS = 'GPU_UTIL|MEM_COPY_UTIL|FB_USED|FB_FREE|FB_RESERVED|GPU_TEMP|POWER_USAGE';
const MIB = 1024 * 1024;

export class SourceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Quote a value for use inside a PromQL label matcher. */
export function promString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

/** Step that yields about 120 points for the range, never under 15 seconds. */
export function stepFor(rangeSeconds) {
  return Math.max(15, Math.round(rangeSeconds / 120));
}

export function createPrometheusSource(config) {
  const { url, bearerToken, basicAuth, timeoutMs, selector } = config.prometheus;
  const { labels, thresholds } = config;
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (bearerToken) headers.authorization = `Bearer ${bearerToken}`;
  else if (basicAuth) headers.authorization = `Basic ${Buffer.from(basicAuth).toString('base64')}`;

  // metric{selector, extra}
  const sel = (name, extra = '') => `${name}{${[selector, extra].filter(Boolean).join(',')}}`;

  async function call(path, params) {
    let res;
    try {
      res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers,
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? `no response within ${timeoutMs} ms` : err.cause?.code || err.message;
      throw new SourceError('unreachable', `Cannot reach Prometheus at ${url}: ${reason}`);
    }
    let body;
    try {
      body = await res.json();
    } catch {
      throw new SourceError('bad_response', `Prometheus at ${url} answered HTTP ${res.status} without JSON`);
    }
    if (!res.ok || body.status !== 'success') {
      throw new SourceError('query_failed', `Prometheus rejected the query (HTTP ${res.status}): ${body.error || 'unknown error'}`);
    }
    return body.data.result;
  }

  const query = (q) => call('/api/v1/query', { query: q });
  const queryRange = (q, start, end, step) => call('/api/v1/query_range', { query: q, start, end, step });

  // Which label holds the hostname; learned from the data unless configured.
  let hostLabel = labels.host || null;

  async function snapshot() {
    const window = `${thresholds.idleWindowMinutes}m`;
    const [samples, windowMax, processSamples] = await Promise.all([
      query(sel('', `__name__=~"DCGM_FI_DEV_(${DCGM_METRICS})"`)),
      query(`max by (${labels.gpuId}) (max_over_time(${sel('DCGM_FI_DEV_GPU_UTIL')}[${window}]))`),
      // Optional: only present when the minus-gpudeck process exporter runs on the servers.
      query(sel('', '__name__=~"gpudeck_process_gpu_(memory_bytes|util_percent)"')).catch(() => null),
    ]);
    const windowMaxUtil = new Map(windowMax.map((s) => [s.metric[labels.gpuId], Number(s.value[1])]));
    if (samples.length) hostLabel = detectHostLabel(samples, labels);
    return buildSnapshot({ samples, windowMaxUtil, processSamples }, config);
  }

  /** History of one GPU, of one server, or of every GPU. */
  async function history({ gpu, host, rangeSeconds }) {
    const step = stepFor(rangeSeconds);
    const end = Math.floor(Date.now() / 1000 / step) * step;
    const start = end - rangeSeconds;
    const id = labels.gpuId;
    let queries;
    if (gpu) {
      const one = (name) => `max(${sel(name, `${id}=${promString(gpu)}`)})`;
      queries = {
        util: one('DCGM_FI_DEV_GPU_UTIL'),
        mem: `${one('DCGM_FI_DEV_FB_USED')} * ${MIB}`,
        temp: one('DCGM_FI_DEV_GPU_TEMP'),
        power: one('DCGM_FI_DEV_POWER_USAGE'),
      };
    } else {
      let scope = '';
      if (host) {
        if (!hostLabel) hostLabel = detectHostLabel(await query(sel('DCGM_FI_DEV_GPU_UTIL')), labels);
        scope = `${hostLabel}=${promString(host)}`;
      }
      const perGpu = (name) => `max by (${id}) (${sel(name, scope)})`;
      queries = {
        util: `avg(${perGpu('DCGM_FI_DEV_GPU_UTIL')})`,
        mem: `sum(${perGpu('DCGM_FI_DEV_FB_USED')}) * ${MIB}`,
        temp: `max(${sel('DCGM_FI_DEV_GPU_TEMP', scope)})`,
        power: `sum(${perGpu('DCGM_FI_DEV_POWER_USAGE')})`,
      };
    }
    const names = Object.keys(queries);
    const results = await Promise.all(names.map((n) => queryRange(queries[n], start, end, step)));
    const series = {};
    names.forEach((n, i) => {
      series[n] = (results[i][0]?.values || []).map(([t, v]) => [t, Number(v)]);
    });
    return { start, end, step, series };
  }

  return {
    type: 'prometheus',
    // Shown in the UI; credentials in the URL, if any, are stripped.
    describe: () => url.replace(/\/\/[^@/]*@/, '//'),
    snapshot,
    history,
  };
}
