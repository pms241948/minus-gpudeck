// A simulated group of GPU servers. Every value is a pure function of time, so the
// current reading and any point of its history agree with each other. Used by
// the mock data source and by tools/fake-dcgm-exporter.js.

const MIB = 1024 * 1024;

const MODELS = {
  a100: { name: 'NVIDIA A100-SXM4-80GB', memMiB: 81920, maxWatt: 400, idleWatt: 58 },
  h100: { name: 'NVIDIA H100 80GB HBM3', memMiB: 81559, maxWatt: 690, idleWatt: 72 },
  l40s: { name: 'NVIDIA L40S', memMiB: 46068, maxWatt: 350, idleWatt: 36 },
  t4: { name: 'Tesla T4', memMiB: 15360, maxWatt: 70, idleWatt: 11 },
};

const NODES = [
  { name: 'gpu-a100-01', model: 'a100', count: 8 },
  { name: 'gpu-a100-02', model: 'a100', count: 8 },
  { name: 'gpu-h100-01', model: 'h100', count: 8 },
  { name: 'gpu-l40s-01', model: 'l40s', count: 4 },
  { name: 'gpu-l40s-02', model: 'l40s', count: 4 },
  { name: 'gpu-t4-01', model: 't4', count: 4 },
];

// kind decides the shape of the utilization curve; mem is the fraction of GPU
// memory the workload holds; procs are its GPU processes and user owns them.
// ns/pod/ctr only become labels on the simulated dcgm-exporter series.
const WORKLOADS = [
  { ns: 'ml-research', pod: 'llm-pretrain-7b-worker-0', user: 'dkim', ctr: 'trainer', node: 'gpu-a100-01', gpus: [0, 1, 2, 3], kind: 'train', mem: 0.93, procs: ['python train.py'] },
  { ns: 'ml-research', pod: 'llm-pretrain-7b-worker-1', user: 'dkim', ctr: 'trainer', node: 'gpu-a100-01', gpus: [4, 5, 6, 7], kind: 'train', mem: 0.93, procs: ['python train.py'] },
  { ns: 'vision', pod: 'detr-finetune-x8k2p', user: 'yjlee', ctr: 'main', node: 'gpu-a100-02', gpus: [0, 1], kind: 'train', mem: 0.71, procs: ['python tools/train_net.py'] },
  { ns: 'ml-research', pod: 'notebook-jhpark-0', user: 'jhpark', ctr: 'notebook', node: 'gpu-a100-02', gpus: [2], kind: 'held', mem: 0.16, procs: ['python -m ipykernel_launcher', 'python -m ipykernel_launcher'] },
  { ns: 'speech', pod: 'whisper-ft-3-b7xq9', user: 'hschoi', ctr: 'main', node: 'gpu-a100-02', gpus: [3, 4], kind: 'bursty', mem: 0.58, procs: ['python finetune.py'] },
  { ns: 'ml-research', pod: 'rag-eval-batch-29417400-zk4pm', user: 'mlops', ctr: 'eval', node: 'gpu-a100-02', gpus: [5], kind: 'batch', mem: 0.44, procs: ['python eval.py'] },
  { ns: 'llm-serving', pod: 'vllm-qwen-72b-0', user: 'svc-llm', ctr: 'vllm', node: 'gpu-h100-01', gpus: [0, 1, 2, 3], kind: 'serve', mem: 0.9, procs: ['python -m vllm.entrypoints.openai.api_server'], vllm: { model: 'Qwen/Qwen2.5-72B-Instruct', peakTps: 1900, slots: 64, demand: 1.05, ttft: 0.19, outTokens: 420, promptTokens: 1800 } },
  // Asked for more than it can serve at busy hours, so requests queue.
  { ns: 'llm-serving', pod: 'vllm-deepseek-r1-32b-0', user: 'svc-llm', ctr: 'vllm', node: 'gpu-a100-02', gpus: [6, 7], kind: 'serve', mem: 0.88, procs: ['python -m vllm.entrypoints.openai.api_server'], vllm: { model: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B', peakTps: 1150, slots: 32, demand: 1.75, ttft: 0.24, outTokens: 900, promptTokens: 1100 } },
  { ns: 'llm-serving', pod: 'vllm-llama-8b-0', user: 'svc-llm', ctr: 'vllm', node: 'gpu-l40s-02', gpus: [2], kind: 'serve', mem: 0.86, procs: ['python -m vllm.entrypoints.openai.api_server'], vllm: { model: 'meta-llama/Llama-3.1-8B-Instruct', peakTps: 1500, slots: 48, demand: 0.95, ttft: 0.06, outTokens: 260, promptTokens: 900 } },
  { ns: 'llm-serving', pod: 'vllm-llama-8b-1', user: 'svc-llm', ctr: 'vllm', node: 'gpu-l40s-02', gpus: [3], kind: 'serve', mem: 0.86, procs: ['python -m vllm.entrypoints.openai.api_server'], vllm: { model: 'meta-llama/Llama-3.1-8B-Instruct', peakTps: 1500, slots: 48, demand: 0.95, ttft: 0.06, outTokens: 260, promptTokens: 900 } },
  { ns: 'ml-research', pod: 'sdxl-train-0', user: 'syoon', ctr: 'trainer', node: 'gpu-h100-01', gpus: [4, 5], kind: 'train', mem: 0.82, procs: ['accelerate launch'] },
  { ns: 'ml-research', pod: 'notebook-syoon-0', user: 'syoon', ctr: 'notebook', node: 'gpu-h100-01', gpus: [6], kind: 'held', mem: 0.31, procs: ['python -m ipykernel_launcher'] },
  { ns: 'vision', pod: 'triton-detector-6d9f7c4b8-2xkvn', user: 'svc-vision', ctr: 'triton', node: 'gpu-l40s-01', gpus: [0], kind: 'serve', mem: 0.52, procs: ['tritonserver'] },
  { ns: 'vision', pod: 'triton-detector-6d9f7c4b8-p8w5t', user: 'svc-vision', ctr: 'triton', node: 'gpu-l40s-01', gpus: [1], kind: 'serve', mem: 0.52, procs: ['tritonserver'] },
  { ns: 'render', pod: 'blender-farm-worker-4', user: 'render', ctr: 'worker', node: 'gpu-l40s-01', gpus: [2], kind: 'train', mem: 0.67, procs: ['blender'] },
  { ns: 'speech', pod: 'tts-serving-58c6b9d77f-9hjql', user: 'svc-speech', ctr: 'server', node: 'gpu-l40s-02', gpus: [0], kind: 'serve', mem: 0.38, procs: ['python serve.py'] },
  { ns: 'speech', pod: 'tts-serving-58c6b9d77f-ttm2c', user: 'svc-speech', ctr: 'server', node: 'gpu-l40s-02', gpus: [1], kind: 'serve', mem: 0.38, procs: ['python serve.py'] },
  // Three services sharing one T4.
  { ns: 'edge-infer', pod: 'classifier-7c8d5f9b6-4qmzr', user: 'svc-edge', ctr: 'app', node: 'gpu-t4-01', gpus: [0], kind: 'serve', mem: 0.24, procs: ['python app.py'] },
  { ns: 'edge-infer', pod: 'classifier-7c8d5f9b6-kd8sn', user: 'svc-edge', ctr: 'app', node: 'gpu-t4-01', gpus: [0], kind: 'serve', mem: 0.24, procs: ['python app.py'] },
  { ns: 'edge-infer', pod: 'reranker-5b6c8d7f4-wv2lx', user: 'svc-edge', ctr: 'app', node: 'gpu-t4-01', gpus: [0], kind: 'serve', mem: 0.3, procs: ['python app.py'] },
  { ns: 'docs', pod: 'ocr-api-84f6d5c9b-j7n3h', user: 'svc-docs', ctr: 'api', node: 'gpu-t4-01', gpus: [1], kind: 'serve', mem: 0.46, procs: ['uvicorn main:app'] },
  { ns: 'search', pod: 'embedding-api-66b8c7d5f-r2x9c', user: 'svc-search', ctr: 'api', node: 'gpu-t4-01', gpus: [2], kind: 'bursty', mem: 0.61, procs: ['text-embeddings-router'] },
];

// The one GPU that runs too hot, so the overheating state is visible.
const HOT = 'gpu-h100-01/4';

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Final avalanche, so keys that differ in one character spread apart.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function hex(n, len) {
  return n.toString(16).padStart(len, '0').slice(0, len);
}

function uuidFor(key) {
  const a = hash(key);
  const b = hash(key + '#');
  const c = hash(key + '##');
  return `GPU-${hex(a, 8)}-${hex(b >>> 16, 4)}-${hex(b & 0xffff, 4)}-${hex(c >>> 16, 4)}-${hex(c & 0xffff, 4)}${hex((a ^ b) >>> 0, 8)}`;
}

// Smooth pseudo-noise in [-1, 1]: a few sines with phases derived from a seed.
function noise(seed, t, period) {
  const p1 = (seed % 1000) / 1000;
  const p2 = ((seed >>> 10) % 1000) / 1000;
  const p3 = ((seed >>> 20) % 1000) / 1000;
  const w = (2 * Math.PI) / period;
  return (
    0.55 * Math.sin(w * t + p1 * 6.283) +
    0.3 * Math.sin(w * 2.7 * t + p2 * 6.283) +
    0.15 * Math.sin(w * 7.3 * t + p3 * 6.283)
  );
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function utilFor(kind, seed, t) {
  switch (kind) {
    case 'train': {
      // Near-saturated, with a short evaluation dip roughly every 17 minutes.
      const cycle = 1020 + (seed % 240);
      const phase = (t + (seed % cycle)) % cycle;
      if (phase < 80) return clamp(24 + 10 * noise(seed, t, 40), 5, 100);
      return clamp(95 + 4 * noise(seed, t, 90), 0, 100);
    }
    case 'serve': {
      // Follows a daily request curve that peaks at 06:00 UTC, with traffic jitter on top.
      const day = 0.5 + 0.5 * Math.sin((2 * Math.PI * (t % 86400)) / 86400);
      return clamp(28 + 38 * day + 16 * noise(seed, t, 300) + 7 * noise(seed + 7, t, 35), 2, 100);
    }
    case 'bursty':
      // Starved by its data loader: swings between busy and waiting.
      return clamp(52 + 34 * noise(seed, t, 75) + 9 * noise(seed + 3, t, 20), 0, 100);
    case 'batch': {
      // Runs from minute 10 to the end of every hour.
      const m = (t % 3600) / 60;
      if (m < 10) return 0;
      return clamp(88 + 8 * noise(seed, t, 60), 0, 100);
    }
    case 'held':
      return 0; // memory allocated, nothing running
    default:
      return 0;
  }
}

function memFractionFor(w, seed, t) {
  if (w.kind === 'batch') {
    const m = (t % 3600) / 60;
    if (m < 10) return 0.03;
    return Math.min(w.mem, 0.03 + ((m - 10) / 4) * w.mem);
  }
  return clamp(w.mem + 0.012 * noise(seed + 11, t, 600), 0, 0.99);
}

/**
 * How hard a vLLM server is being asked to work: demand is the share of its
 * capacity that callers want, served is the share it delivers.
 */
function vllmLoad(w, t) {
  // One curve per replica, so its GPUs and its token rate move together.
  const seed = hash(`${w.node}/${w.gpus[0]}/${w.pod}`);
  // The daily request curve of utilFor('serve'), without its fast jitter:
  // queues and token rates change over minutes, not seconds.
  const day = 0.5 + 0.5 * Math.sin((2 * Math.PI * (t % 86400)) / 86400);
  const share = clamp(28 + 38 * day + 16 * noise(seed, t, 2400) + 3 * noise(seed + 7, t, 500), 2, 100) / 100;
  const demand = share * w.vllm.demand;
  return { seed, demand, served: Math.min(demand, 0.96) };
}

const GPUS = [];
for (const node of NODES) {
  const model = MODELS[node.model];
  for (let i = 0; i < node.count; i++) {
    const key = `${node.name}/${i}`;
    GPUS.push({
      key,
      node: node.name,
      index: i,
      uuid: uuidFor(key),
      model,
      seed: hash(key),
      workloads: WORKLOADS.filter((w) => w.node === node.name && w.gpus.includes(i)),
    });
  }
}

/** State of every GPU at unix time t (seconds). */
export function simulate(t) {
  return GPUS.map((g) => {
    let util = 0;
    let memFrac = 0.004; // driver overhead on an empty GPU
    const processes = [];
    for (const w of g.workloads) {
      const seed = hash(`${g.key}/${w.pod}`);
      const u = w.vllm ? clamp(100 * vllmLoad(w, t).served + 3 * noise(seed, t, 40), 2, 100) : utilFor(w.kind, seed, t);
      const f = memFractionFor(w, seed, t);
      util += u;
      memFrac += f;
      w.procs.forEach((command, n) => {
        // A process that spans several GPUs keeps one PID across them.
        const pid = 2000 + (hash(`${w.pod}/${n}`) % 60000);
        processes.push({
          pid,
          command,
          user: w.user,
          // The first process holds a little more than the others.
          memBytes: Math.round(((f * g.model.memMiB) / w.procs.length) * (n === 0 ? 1 + 0.1 * (w.procs.length - 1) : 0.9)) * MIB,
          util: w.procs.length > 1 ? u / w.procs.length : u,
        });
      });
    }
    util = clamp(util, 0, 100);
    memFrac = clamp(memFrac, 0, 0.99);
    const memUsedMiB = Math.round(memFrac * g.model.memMiB);
    const temp = 33 + util * 0.41 + 1.6 * noise(g.seed + 5, t, 240) + (g.key === HOT ? 15 + (100 - util) * 0.38 : 0);
    const power = g.model.idleWatt + (util / 100) * (g.model.maxWatt - g.model.idleWatt) * (0.96 + 0.04 * noise(g.seed + 9, t, 50));
    return {
      host: g.node,
      index: g.index,
      uuid: g.uuid,
      model: g.model.name,
      util: Math.round(util),
      memCopyUtil: Math.round(util * 0.45),
      memUsedMiB,
      memFreeMiB: g.model.memMiB - memUsedMiB,
      temp: Math.round(temp),
      power: Math.round(power * 10) / 10,
      pods: g.workloads.map((w) => ({ namespace: w.ns, pod: w.pod, container: w.ctr })),
      processes,
    };
  });
}

const VLLM_SERVERS = WORKLOADS.filter((w) => w.vllm);

/** State of every vLLM server at unix time t (seconds): one entry per replica. */
export function simulateServing(t) {
  return VLLM_SERVERS.map((w) => {
    const v = w.vllm;
    const { seed, demand, served } = vllmLoad(w, t);
    const outputTps = v.peakTps * served * (0.97 + 0.03 * noise(seed + 21, t, 130));
    const rps = outputTps / v.outTokens;
    const running = Math.max(0, Math.round(v.slots * served + 1.5 * noise(seed + 23, t, 110)));
    // Whatever is asked beyond capacity waits in the queue.
    const backlog = Math.max(0, demand - 0.9);
    const waiting = Math.round(backlog * v.slots * 2.4 * (1 + 0.15 * noise(seed + 25, t, 140)));
    const queueTime = waiting ? (waiting / Math.max(rps, 0.2)) * 0.6 : 0.004;
    const ttft = v.ttft * (1 + 2.2 * served ** 3) + queueTime;
    const e2e = ttft + v.outTokens / Math.max(outputTps / Math.max(running, 1), 1);
    return {
      model: v.model,
      replica: w.pod,
      host: w.node,
      running,
      waiting,
      outputTps,
      promptTps: rps * v.promptTokens,
      rps,
      ttft,
      e2e,
      queueTime,
      kvCache: clamp(0.12 + 0.8 * served + 0.04 * noise(seed + 27, t, 120), 0, 1),
    };
  });
}

export const SIM_GPU_COUNT = GPUS.length;
