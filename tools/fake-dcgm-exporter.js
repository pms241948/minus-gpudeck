// A stand-in for dcgm-exporter (and for the minus-gpudeck process exporter) that
// serves the simulated servers in Prometheus text format. Point a real
// Prometheus at it to try the whole pipeline on a machine without GPUs:
//
//   node tools/fake-dcgm-exporter.js          # serves :9400/metrics
//
// It is a development tool and is not part of the deployed service.
import { createServer } from 'node:http';

import { simulate } from '../server/sim.js';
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

function exposition() {
  const now = Date.now() / 1000;
  const states = simulate(now);
  const byName = new Map();
  for (const sample of [...dcgmSamples(states, now), ...processSamples(states, now)]) {
    const { __name__: name, ...labels } = sample.metric;
    const text = Object.entries(labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',');
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(`${name}{${text}} ${sample.value[1]}`);
  }
  const lines = [];
  for (const [name, samples] of byName) {
    lines.push(`# HELP ${name} ${HELP[name] || name}`, `# TYPE ${name} gauge`, ...samples);
  }
  return `${lines.join('\n')}\n`;
}

createServer((req, res) => {
  if (req.url === '/metrics') res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }).end(exposition());
  else res.writeHead(404).end();
}).listen(port, () => console.log(`fake dcgm-exporter on :${port}/metrics`));
