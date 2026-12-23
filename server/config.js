// All configuration comes from environment variables and is read here only.
import { readFileSync } from 'node:fs';

function num(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got "${raw}"`);
  return n;
}

function secret(env, valueName, fileName) {
  if (env[valueName]) return env[valueName].trim();
  if (env[fileName]) return readFileSync(env[fileName], 'utf8').trim();
  return '';
}

export function loadConfig(env = process.env) {
  const dataSource = (env.DATA_SOURCE || 'prometheus').toLowerCase();
  if (!['prometheus', 'mock'].includes(dataSource)) {
    throw new Error(`DATA_SOURCE must be "prometheus" or "mock", got "${dataSource}"`);
  }
  const prometheusUrl = (env.PROMETHEUS_URL || '').replace(/\/+$/, '');
  if (dataSource === 'prometheus' && !prometheusUrl) {
    throw new Error(
      'PROMETHEUS_URL is required, e.g. PROMETHEUS_URL=http://prometheus.monitoring.svc:9090\n' +
        'To try the UI without any GPU server, run with DATA_SOURCE=mock.',
    );
  }

  return {
    port: num(env, 'PORT', 8080),
    host: env.HOST || '0.0.0.0',
    dataSource,
    // Shown in the page header: a name for this group of GPU servers.
    siteName: env.SITE_NAME || (dataSource === 'mock' ? 'demo' : ''),
    refreshSeconds: Math.max(2, num(env, 'REFRESH_SECONDS', 5)),

    prometheus: {
      url: prometheusUrl,
      bearerToken: secret(env, 'PROMETHEUS_BEARER_TOKEN', 'PROMETHEUS_BEARER_TOKEN_FILE'),
      basicAuth: secret(env, 'PROMETHEUS_BASIC_AUTH', 'PROMETHEUS_BASIC_AUTH_FILE'), // user:password
      timeoutMs: num(env, 'PROMETHEUS_TIMEOUT_MS', 10_000),
      // Extra label matchers added to every query, for a Prometheus/Thanos that
      // holds more than the servers to show. Example: cluster="prod-a"
      selector: (env.METRIC_SELECTOR || '').trim(),
    },

    labels: {
      // Label that identifies one physical GPU. dcgm-exporter uses UUID.
      gpuId: env.GPU_ID_LABEL || 'UUID',
      gpuIndex: env.GPU_INDEX_LABEL || 'gpu',
      model: env.GPU_MODEL_LABEL || 'modelName',
      // Label holding the server's hostname. Empty means: use the first of
      // Hostname, node, kubernetes_node, instance that the data carries.
      host: env.HOST_LABEL || '',
    },

    // vLLM serving metrics, read from the same Prometheus. Optional: without
    // them the page shows GPUs only.
    serving: {
      // Label matchers for the vLLM series; METRIC_SELECTOR unless set.
      selector: (env.VLLM_METRIC_SELECTOR ?? env.METRIC_SELECTOR ?? '').trim(),
      modelLabel: env.VLLM_MODEL_LABEL || 'model_name',
      // Window of the token and request rates. Keep it at least twice the
      // scrape interval of the vLLM targets.
      rateWindowSeconds: Math.max(15, num(env, 'VLLM_RATE_WINDOW_SECONDS', 60)),
    },

    thresholds: {
      // A GPU whose memory is held while its utilization stayed under
      // idleUtil for the whole window is reported as idle.
      idleUtil: num(env, 'IDLE_UTIL_PERCENT', 5),
      idleWindowMinutes: num(env, 'IDLE_WINDOW_MINUTES', 30),
      // Memory in use above this share of the GPU counts as "held".
      heldMemoryPercent: num(env, 'HELD_MEMORY_PERCENT', 5),
      hotTemp: num(env, 'HOT_TEMP_CELSIUS', 85),
      // A model with this many requests waiting is flagged.
      queueWarn: num(env, 'QUEUE_WARN_REQUESTS', 10),
    },
  };
}
