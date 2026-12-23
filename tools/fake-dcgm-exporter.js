// A stand-in for the exporters minus-gpudeck reads: dcgm-exporter, the
// minus-gpudeck process exporter and the /metrics endpoint of vLLM. It serves
// the simulated servers in Prometheus text format. Point a real Prometheus at
// it to try the whole pipeline on a machine without GPUs:
//
//   node tools/fake-dcgm-exporter.js          # serves :9400/metrics
//
// It is a development tool and is not part of the deployed service.
import { createServer } from 'node:http';

import { simulate, simulateServing } from '../server/sim.js';
import { dcgmSamples, processSamples } from '../server/sources/mock.js';

const port = Number(process.env.PORT || 9400);

const HELP = {
  DCGM_FI_DEV_GPU_UTIL: 'GPU utilization (in %).',
  DCGM_FI_DEV_MEM_COPY_UTIL: 'Memory utilization (in %).',
  DCGM_FI_DEV_FB_USED: 'Framebuffer memory used (in MiB).',
  DCGM_FI_DEV_FB_FREE: 'Framebuffer memory free (in MiB).',
  DCGM_FI_DEV_GPU_TEMP: 'GPU temperature (in C).',
  DCGM_FI_DEV_POWER_USAGE: 'Power draw (in W).',
  gpudeck_process_gpu_memory_bytes: 'GPU memory held by a process.',
  gpudeck_process_gpu_util_percent: 'GPU compute utilization of a process over the last sample period.',
};

const escapeLabel = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labelText = (labels) => Object.entries(labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',');

function gpuExposition(now) {
  const states = simulate(now);
  const byName = new Map();
  for (const sample of [...dcgmSamples(states, now), ...processSamples(states, now)]) {
    const { __name__: name, ...labels } = sample.metric;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(`${name}{${labelText(labels)}} ${sample.value[1]}`);
  }
  const lines = [];
  for (const [name, samples] of byName) {
    lines.push(`# HELP ${name} ${HELP[name] || name}`, `# TYPE ${name} gauge`, ...samples);
  }
  return lines;
}

// vLLM publishes counters and histograms, which only make sense accumulated.
// The simulator gives rates, so this keeps running totals per server and adds
// to them on every scrape.
const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10, 20, 40, 80, 160];
const HISTOGRAMS = {
  'vllm:time_to_first_token_seconds': (s) => s.ttft,
  'vllm:e2e_request_latency_seconds': (s) => s.e2e,
  'vllm:request_queue_time_seconds': (s) => s.queueTime,
};
const totals = new Map();

function accumulate(now) {
  const states = simulateServing(now);
  for (const s of states) {
    let acc = totals.get(s.replica);
    if (!acc) {
      acc = { at: now, generation: 0, prompt: 0, success: 0, histograms: {} };
      for (const name of Object.keys(HISTOGRAMS)) acc.histograms[name] = { counts: BUCKETS.map(() => 0), sum: 0, count: 0 };
      totals.set(s.replica, acc);
    }
    const elapsed = Math.min(60, Math.max(0, now - acc.at));
    acc.at = now;
    const finished = s.rps * elapsed;
    acc.generation += s.outputTps * elapsed;
    acc.prompt += s.promptTps * elapsed;
    acc.success += finished;
    for (const [name, pick] of Object.entries(HISTOGRAMS)) {
      const hist = acc.histograms[name];
      // Most requests land near the typical value; one in ten takes about twice as long.
      for (const [value, share] of [[pick(s), 0.9], [pick(s) * 2, 0.1]]) {
        BUCKETS.forEach((le, i) => {
          if (value <= le) hist.counts[i] += finished * share;
        });
        hist.sum += value * finished * share;
        hist.count += finished * share;
      }
    }
  }
  return states;
}

function vllmExposition(now) {
  const states = accumulate(now);
  // Real vLLM servers are separate scrape targets and differ by `instance`;
  // here they share one target, so a label keeps their series apart.
  const labelsOf = (s) => ({ model_name: s.model, engine: '0', replica: s.replica });
  const lines = [];
  const family = (name, type, value) => {
    lines.push(`# TYPE ${name} ${type}`, ...states.map((s) => `${name}{${labelText(labelsOf(s))}} ${value(s, totals.get(s.replica))}`));
  };
  family('vllm:num_requests_running', 'gauge', (s) => s.running);
  family('vllm:num_requests_waiting', 'gauge', (s) => s.waiting);
  family('vllm:kv_cache_usage_perc', 'gauge', (s) => s.kvCache.toFixed(4));
  family('vllm:generation_tokens_total', 'counter', (s, acc) => acc.generation.toFixed(1));
  family('vllm:prompt_tokens_total', 'counter', (s, acc) => acc.prompt.toFixed(1));
  lines.push('# TYPE vllm:request_success_total counter', ...states.map((s) => `vllm:request_success_total{${labelText({ ...labelsOf(s), finished_reason: 'stop' })}} ${totals.get(s.replica).success.toFixed(3)}`));
  for (const name of Object.keys(HISTOGRAMS)) {
    lines.push(`# TYPE ${name} histogram`);
    for (const s of states) {
      const hist = totals.get(s.replica).histograms[name];
      const labels = labelsOf(s);
      BUCKETS.forEach((le, i) => lines.push(`${name}_bucket{${labelText({ ...labels, le })}} ${hist.counts[i].toFixed(3)}`));
      lines.push(
        `${name}_bucket{${labelText({ ...labels, le: '+Inf' })}} ${hist.count.toFixed(3)}`,
        `${name}_sum{${labelText(labels)}} ${hist.sum.toFixed(3)}`,
        `${name}_count{${labelText(labels)}} ${hist.count.toFixed(3)}`,
      );
    }
  }
  return lines;
}

function exposition() {
  const now = Date.now() / 1000;
  return `${[...gpuExposition(now), ...vllmExposition(now)].join('\n')}\n`;
}

createServer((req, res) => {
  if (req.url === '/metrics') res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }).end(exposition());
  else res.writeHead(404).end();
}).listen(port, () => console.log(`fake exporters (dcgm, process, vLLM) on :${port}/metrics`));
