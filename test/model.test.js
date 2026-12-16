import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../server/config.js';
import { buildSnapshot, detectHostLabel } from '../server/model.js';

const MIB = 1024 * 1024;
const config = (env = {}) => loadConfig({ DATA_SOURCE: 'mock', ...env });

/** DCGM samples for one GPU; extra labels are merged into every series. */
function gpu({ uuid, index = 0, host = 'gpu-01', util = 0, used = 5, free = 995, temp = 40, power = 50, reserved }, extra = {}) {
  const base = { UUID: uuid, gpu: String(index), Hostname: host, modelName: 'Test GPU', ...extra };
  const values = {
    DCGM_FI_DEV_GPU_UTIL: util,
    DCGM_FI_DEV_FB_USED: used,
    DCGM_FI_DEV_FB_FREE: free,
    DCGM_FI_DEV_GPU_TEMP: temp,
    DCGM_FI_DEV_POWER_USAGE: power,
  };
  if (reserved !== undefined) values.DCGM_FI_DEV_FB_RESERVED = reserved;
  return Object.entries(values).map(([name, v]) => ({ metric: { __name__: name, ...base }, value: [0, String(v)] }));
}

const proc = (name, labels, value) => ({ metric: { __name__: name, ...labels }, value: [0, String(value)] });

const build = (samples, { windowMaxUtil = new Map(), processSamples = null, env } = {}) =>
  buildSnapshot({ samples, windowMaxUtil, processSamples }, config(env));

test('GPUs are grouped by hostname; servers and GPUs come out in natural order', () => {
  const snap = build([
    ...gpu({ uuid: 'GPU-c', host: 'gpu-10', index: 0 }),
    ...gpu({ uuid: 'GPU-b', host: 'gpu-2', index: 1 }),
    ...gpu({ uuid: 'GPU-a', host: 'gpu-2', index: 0 }),
  ]);
  assert.deepEqual(snap.servers.map((s) => s.host), ['gpu-2', 'gpu-10']);
  assert.deepEqual(snap.servers[0].gpus.map((g) => g.id), ['GPU-a', 'GPU-b']);
  assert.equal(snap.servers[0].gpus[0].host, 'gpu-2');
  assert.equal(snap.summary.servers, 2);
  assert.equal(snap.summary.gpus, 3);
});

test('readings are converted: memory to bytes, total includes reserved memory', () => {
  const [g] = build(gpu({ uuid: 'GPU-1', util: 37, used: 1000, free: 3000, reserved: 96, temp: 61, power: 180 })).servers[0].gpus;
  assert.equal(g.util, 37);
  assert.equal(g.memUsed, 1000 * MIB);
  assert.equal(g.memTotal, 4096 * MIB);
  assert.equal(g.temp, 61);
  assert.equal(g.power, 180);
  assert.equal(g.model, 'Test GPU');
});

test('several series for one GPU collapse into one GPU', () => {
  // On Kubernetes, dcgm-exporter repeats a shared GPU once per pod.
  const snap = build([
    ...gpu({ uuid: 'GPU-1', util: 80, used: 600, free: 400 }, { namespace: 'a', pod: 'one' }),
    ...gpu({ uuid: 'GPU-1', util: 80, used: 600, free: 400 }, { namespace: 'b', pod: 'two' }),
  ]);
  assert.equal(snap.summary.gpus, 1);
  assert.equal(snap.servers[0].gpus[0].memUsed, 600 * MIB);
  assert.equal(snap.summary.memTotal, 1000 * MIB);
});

test('state: active while working, idle when memory is held without work, standby otherwise', () => {
  const snap = build(
    [
      ...gpu({ uuid: 'GPU-busy', index: 0, util: 90, used: 800, free: 200 }),
      ...gpu({ uuid: 'GPU-held', index: 1, util: 0, used: 800, free: 200 }),
      ...gpu({ uuid: 'GPU-between', index: 2, util: 0, used: 800, free: 200 }),
      ...gpu({ uuid: 'GPU-empty', index: 3, util: 0, used: 5, free: 995 }),
    ],
    { windowMaxUtil: new Map([['GPU-busy', 95], ['GPU-held', 2], ['GPU-between', 88], ['GPU-empty', 0]]) },
  );
  assert.deepEqual(snap.servers[0].gpus.map((g) => g.state), ['active', 'idle', 'active', 'free']);
  assert.deepEqual([snap.summary.active, snap.summary.idle, snap.summary.free], [2, 1, 1]);
});

test('without window data, the current reading decides', () => {
  const snap = build(gpu({ uuid: 'GPU-1', util: 0, used: 800, free: 200 }));
  assert.equal(snap.servers[0].gpus[0].state, 'idle');
});

test('thresholds are configurable', () => {
  const samples = [...gpu({ uuid: 'GPU-1', util: 8, used: 30, free: 970, temp: 78 })];
  assert.equal(build(samples).servers[0].gpus[0].state, 'active');
  assert.equal(build(samples).servers[0].gpus[0].hot, false);
  const strict = build(samples, { env: { IDLE_UTIL_PERCENT: '10', HELD_MEMORY_PERCENT: '2', HOT_TEMP_CELSIUS: '75' } }).servers[0].gpus[0];
  assert.equal(strict.state, 'idle');
  assert.equal(strict.hot, true);
});

test('summary adds up and names the hottest reading', () => {
  const snap = build([
    ...gpu({ uuid: 'GPU-1', host: 'a', util: 100, used: 500, free: 500, temp: 88, power: 300 }),
    ...gpu({ uuid: 'GPU-2', host: 'b', util: 50, used: 100, free: 900, temp: 60, power: 100 }),
  ]);
  assert.equal(snap.summary.utilAvg, 75);
  assert.equal(snap.summary.memUsed, 600 * MIB);
  assert.equal(snap.summary.memTotal, 2000 * MIB);
  assert.equal(snap.summary.power, 400);
  assert.equal(snap.summary.tempMax, 88);
  assert.equal(snap.summary.hot, 1);
});

test('processes are joined to their GPU and counted', () => {
  const labels = { gpu_uuid: 'GPU-2', pid: '4242', command: 'python train.py', user: 'dana', host: 'ignored' };
  const snap = build(
    [...gpu({ uuid: 'GPU-1', host: 'gpu-01', index: 0 }), ...gpu({ uuid: 'GPU-2', host: 'gpu-01', index: 1, util: 70, used: 900, free: 100 })],
    {
      processSamples: [
        proc('gpudeck_process_gpu_memory_bytes', labels, 800 * MIB),
        proc('gpudeck_process_gpu_util_percent', labels, 68),
        proc('gpudeck_process_gpu_memory_bytes', { gpu_uuid: 'GPU-gone', pid: '7', command: 'x', user: '' }, MIB),
      ],
    },
  );
  assert.deepEqual(snap.processes[0], { pid: 4242, command: 'python train.py', user: 'dana', gpuId: 'GPU-2', memUsed: 800 * MIB, util: 68, host: 'gpu-01', gpuIndex: 1 });
  // A process on a GPU that reports no DCGM series is still listed.
  assert.deepEqual([snap.processes[1].host, snap.processes[1].gpuIndex, snap.processes[1].util], ['', null, null]);
  assert.deepEqual(snap.servers[0].gpus.map((g) => g.processCount), [0, 1]);
});

test('without the process exporter, processes are unknown rather than empty', () => {
  const snap = build(gpu({ uuid: 'GPU-1' }));
  assert.equal(snap.processes, null);
  assert.equal(snap.servers[0].gpus[0].processCount, null);
  assert.equal(build(gpu({ uuid: 'GPU-1' }), { processSamples: [] }).processes, null);
});

test('the hostname label is detected, and can be set', () => {
  const bare = gpu({ uuid: 'GPU-1' }).map((s) => {
    const { Hostname, ...metric } = s.metric;
    return { ...s, metric: { ...metric, instance: '10.0.0.7:9400', rack: 'r12' } };
  });
  assert.equal(detectHostLabel(bare, config().labels), 'instance');
  assert.equal(build(bare).servers[0].host, '10.0.0.7:9400');
  assert.equal(build(bare, { env: { HOST_LABEL: 'rack' } }).servers[0].host, 'r12');
});

test('a GPU without a UUID label is still told apart by host and index', () => {
  const noUuid = (host, index) => gpu({ uuid: undefined, host, index }).map((s) => {
    const { UUID, ...metric } = s.metric;
    return { ...s, metric };
  });
  const snap = build([...noUuid('a', 0), ...noUuid('a', 1), ...noUuid('b', 0)]);
  assert.equal(snap.summary.gpus, 3);
});

test('no samples: an empty snapshot, not an error', () => {
  const snap = build([]);
  assert.deepEqual(snap.servers, []);
  assert.equal(snap.summary.gpus, 0);
  assert.equal(snap.summary.utilAvg, 0);
  assert.equal(snap.summary.tempMax, null);
});
