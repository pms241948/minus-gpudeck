// Model serving: turns vLLM's Prometheus metrics into one row per served
// model. Both data sources feed buildServing(), so the simulator exercises the
// same code as a real Prometheus.
//
// Metric names follow https://docs.vllm.ai/en/latest/usage/metrics.html.
// Counters are matched with and without the _total suffix that the Prometheus
// client adds, and the KV cache gauge under its current and its older name.

/** Latency quantiles are taken over this window; token rates use the configured one. */
export const LATENCY_WINDOW = '5m';

const quote = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

function selectors({ selector, modelLabel }, model) {
  const scope = [selector, model ? `${modelLabel}=${quote(model)}` : ''].filter(Boolean);
  return {
    gauge: (name) => `${name}{${scope.join(',')}}`,
    counter: (name) => `{${[`__name__=~"${name}(_total)?"`, ...scope].join(',')}}`,
    named: (pattern) => `{${[`__name__=~"${pattern}"`, ...scope].join(',')}}`,
  };
}

/** Instant queries for the current state of every model: { key: PromQL }. */
export function servingQueries(serving) {
  const { gauge, counter, named } = selectors(serving);
  const by = `by (${serving.modelLabel})`;
  const rate = (name) => `sum ${by} (rate(${counter(name)}[${serving.rateWindowSeconds}s]))`;
  const quantile = (q, name) =>
    `histogram_quantile(${q}, sum by (${serving.modelLabel}, le) (rate(${gauge(`${name}_bucket`)}[${LATENCY_WINDOW}])))`;
  return {
    running: `sum ${by} (${gauge('vllm:num_requests_running')})`,
    waiting: `sum ${by} (${gauge('vllm:num_requests_waiting')})`,
    replicas: `count ${by} (${gauge('vllm:num_requests_running')})`,
    outputTps: rate('vllm:generation_tokens'),
    promptTps: rate('vllm:prompt_tokens'),
    rps: rate('vllm:request_success'),
    ttftP50: quantile(0.5, 'vllm:time_to_first_token_seconds'),
    ttftP95: quantile(0.95, 'vllm:time_to_first_token_seconds'),
    e2eP95: quantile(0.95, 'vllm:e2e_request_latency_seconds'),
    queueP95: quantile(0.95, 'vllm:request_queue_time_seconds'),
    cache: `avg ${by} (${named('vllm:(kv|gpu)_cache_usage_perc')})`,
  };
}

/**
 * Range queries for one model, or for all of them together when model is empty.
 * With byModel every query keeps the model label, so each model gets its own series.
 */
export function servingHistoryQueries(serving, model, byModel = false) {
  const { gauge, counter } = selectors(serving, model);
  const by = byModel ? ` by (${serving.modelLabel})` : '';
  const le = byModel ? `by (${serving.modelLabel}, le)` : 'by (le)';
  return {
    outputTps: `sum${by}(rate(${counter('vllm:generation_tokens')}[${serving.rateWindowSeconds}s]))`,
    waiting: `sum${by}(${gauge('vllm:num_requests_waiting')})`,
    running: `sum${by}(${gauge('vllm:num_requests_running')})`,
    ttft: `histogram_quantile(0.95, sum ${le} (rate(${gauge('vllm:time_to_first_token_seconds_bucket')}[${LATENCY_WINDOW}])))`,
  };
}

const FIELDS = ['running', 'waiting', 'replicas', 'outputTps', 'promptTps', 'rps', 'ttftP50', 'ttftP95', 'e2eP95', 'queueP95', 'cache'];

/**
 * @param {Record<string, Array<{metric: object, value: [number, string]}>|null>} vectors  results of servingQueries
 * @returns {{summary: object, models: object[]}|null}  null when Prometheus holds no vLLM series
 */
export function buildServing(vectors, config) {
  const label = config.serving.modelLabel;
  const byName = new Map();
  for (const field of FIELDS) {
    for (const { metric, value } of vectors[field] || []) {
      const name = metric[label] || '';
      if (!byName.has(name)) byName.set(name, Object.fromEntries(FIELDS.map((f) => [f, null])));
      const v = Number(value[1]);
      // A quantile over a window without requests is NaN: unknown, not zero.
      if (Number.isFinite(v)) byName.get(name)[field] = v;
    }
  }
  if (!byName.size) return null;

  const models = [...byName.entries()]
    .map(([name, m]) => ({
      name,
      replicas: m.replicas ?? 1,
      running: m.running,
      waiting: m.waiting,
      outputTps: m.outputTps,
      promptTps: m.promptTps,
      requestsPerSecond: m.rps,
      ttftP50: m.ttftP50,
      ttftP95: m.ttftP95,
      e2eP95: m.e2eP95,
      queueP95: m.queueP95,
      // vLLM reports a fraction, where 1 means full.
      kvCache: m.cache === null ? null : m.cache * 100,
      queued: (m.waiting ?? 0) >= config.thresholds.queueWarn,
    }))
    // By name, so a row keeps its place while its numbers change.
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const sum = (pick) => models.reduce((acc, m) => acc + (pick(m) ?? 0), 0);
  return {
    summary: {
      models: models.length,
      replicas: sum((m) => m.replicas),
      running: sum((m) => m.running),
      waiting: sum((m) => m.waiting),
      outputTps: sum((m) => m.outputTps),
      promptTps: sum((m) => m.promptTps),
      requestsPerSecond: sum((m) => m.requestsPerSecond),
      queued: models.filter((m) => m.queued).length,
    },
    models,
  };
}
