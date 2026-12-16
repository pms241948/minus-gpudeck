import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';

import { loadConfig } from '../server/config.js';
import { createApp } from '../server/index.js';
import { promString, stepFor } from '../server/sources/prometheus.js';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
}

const close = (server) => new Promise((resolve) => server.close(resolve));

describe('with the built-in simulator', () => {
  let app;
  let base;
  before(async () => {
    app = createApp(loadConfig({ DATA_SOURCE: 'mock' }));
    base = await listen(app);
  });
  after(() => close(app));

  test('snapshot describes every server', async () => {
    const res = await fetch(`${base}/api/snapshot`);
    assert.equal(res.status, 200);
    const snap = await res.json();
    assert.equal(snap.source.type, 'mock');
    assert.equal(snap.site, 'demo');
    assert.equal(snap.summary.servers, 6);
    assert.equal(snap.summary.gpus, 36);
    assert.equal(snap.summary.active + snap.summary.idle + snap.summary.free, 36);
    assert.equal(snap.servers.length, 6);
    assert.ok(snap.servers.every((server) => server.host && server.gpus.every((g) => g.host === server.host)));
    assert.ok(snap.processes.length > 0);
    for (const p of snap.processes) {
      const gpu = snap.servers.flatMap((server) => server.gpus).find((g) => g.id === p.gpuId);
      assert.equal(p.host, gpu.host);
      assert.ok(p.user, `process ${p.pid} has no owner`);
      assert.ok(p.memUsed <= gpu.memTotal, `process ${p.pid} holds more than its GPU has`);
    }
    // Nothing about Kubernetes objects leaves the server.
    assert.doesNotMatch(JSON.stringify(snap), /namespace|"pod/);
  });

  test('history covers the requested range, for everything, one server and one GPU', async () => {
    const all = await (await fetch(`${base}/api/history?range=15m`)).json();
    assert.equal(all.end - all.start, 900);
    assert.equal(all.series.util.length, 900 / all.step + 1);

    const snap = await (await fetch(`${base}/api/snapshot`)).json();
    const server = snap.servers[0];
    const scoped = await (await fetch(`${base}/api/history?range=15m&host=${encodeURIComponent(server.host)}`)).json();
    assert.equal(scoped.host, server.host);
    assert.ok(scoped.series.mem.at(-1)[1] < all.series.mem.at(-1)[1]);

    const gpu = server.gpus[0];
    const one = await (await fetch(`${base}/api/history?range=1h&gpu=${encodeURIComponent(gpu.id)}`)).json();
    assert.equal(one.gpu, gpu.id);
    assert.ok(one.series.util.every(([, v]) => v >= 0 && v <= 100));
  });

  test('bad input is rejected', async () => {
    assert.equal((await fetch(`${base}/api/history?range=2h`)).status, 400);
    assert.equal((await fetch(`${base}/api/history?gpu=${'x'.repeat(300)}`)).status, 400);
    assert.equal((await fetch(`${base}/api/history?host=${'x'.repeat(300)}`)).status, 400);
    assert.equal((await fetch(`${base}/api/nope`)).status, 404);
    assert.equal((await fetch(`${base}/api/snapshot`, { method: 'POST' })).status, 405);
  });

  test('static files are served, and nothing outside the web root', async () => {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal((await fetch(`${base}/js/app.js`)).status, 200);
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 403);
    assert.equal((await fetch(`${base}/missing.js`)).status, 404);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  });
});

describe('with Prometheus', () => {
  let prometheus;
  let prometheusUrl;
  let requests;
  let respond;

  before(async () => {
    prometheus = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const params = Object.fromEntries(new URLSearchParams(body));
        requests.push({ path: req.url, params, authorization: req.headers.authorization });
        const { status = 200, json } = respond(req.url, params);
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
      });
    });
    prometheusUrl = await listen(prometheus);
  });
  after(() => close(prometheus));

  const vector = (result) => ({ json: { status: 'success', data: { resultType: 'vector', result } } });
  const sample = (name, labels, value) => ({ metric: { __name__: name, ...labels }, value: [0, String(value)] });

  async function withApp(env, run) {
    requests = [];
    const app = createApp(loadConfig({ DATA_SOURCE: 'prometheus', PROMETHEUS_URL: prometheusUrl, ...env }));
    const base = await listen(app);
    try {
      await run(base);
    } finally {
      await close(app);
    }
  }

  test('builds the snapshot from DCGM series and sends the selector and token', async () => {
    const gpu = { UUID: 'GPU-1', gpu: '0', Hostname: 'gpu-01', modelName: 'Test GPU', site: 'lab', instance: '10.0.0.7:9400' };
    const owner = { gpu_uuid: 'GPU-1', pid: '4242', command: 'python train.py', user: 'dana', host: 'gpu-01' };
    respond = (path, { query }) => {
      if (query.includes('max_over_time')) return vector([{ metric: { UUID: 'GPU-1' }, value: [0, '97'] }]);
      if (query.includes('gpudeck_process')) return vector([sample('gpudeck_process_gpu_memory_bytes', owner, 2 ** 30)]);
      return vector([
        sample('DCGM_FI_DEV_GPU_UTIL', gpu, 91),
        sample('DCGM_FI_DEV_FB_USED', gpu, 4096),
        sample('DCGM_FI_DEV_FB_FREE', gpu, 4096),
        sample('DCGM_FI_DEV_GPU_TEMP', gpu, 66),
        sample('DCGM_FI_DEV_POWER_USAGE', gpu, 250),
      ]);
    };
    await withApp({ METRIC_SELECTOR: 'site="lab"', PROMETHEUS_BEARER_TOKEN: 's3cret', SITE_NAME: 'Lab' }, async (base) => {
      const snap = await (await fetch(`${base}/api/snapshot`)).json();
      assert.equal(snap.site, 'Lab');
      assert.equal(snap.summary.gpus, 1);
      assert.equal(snap.servers[0].host, 'gpu-01');
      assert.equal(snap.servers[0].gpus[0].util, 91);
      assert.equal(snap.servers[0].gpus[0].temp, 66);
      assert.equal(snap.servers[0].gpus[0].memTotal, 8192 * 1024 * 1024);
      assert.equal(snap.servers[0].gpus[0].processCount, 1);
      assert.deepEqual([snap.processes[0].user, snap.processes[0].host, snap.processes[0].gpuIndex], ['dana', 'gpu-01', 0]);
      assert.equal(requests.length, 3);
      for (const r of requests) {
        assert.equal(r.path, '/api/v1/query');
        assert.equal(r.authorization, 'Bearer s3cret');
        assert.match(r.params.query, /site="lab"/);
      }
      assert.ok(!JSON.stringify(snap).includes('s3cret'));
    });
  });

  test('a Prometheus without process metrics still gives GPU data', async () => {
    const gpu = { UUID: 'GPU-1', gpu: '0', Hostname: 'gpu-01' };
    respond = (path, { query }) => {
      if (query.includes('gpudeck_process')) return { status: 500, json: { status: 'error', error: 'boom' } };
      if (query.includes('max_over_time')) return vector([]);
      return vector([sample('DCGM_FI_DEV_GPU_UTIL', gpu, 12)]);
    };
    await withApp({}, async (base) => {
      const res = await fetch(`${base}/api/snapshot`);
      assert.equal(res.status, 200);
      const snap = await res.json();
      assert.equal(snap.processes, null);
      assert.equal(snap.servers[0].gpus[0].util, 12);
    });
  });

  test('history asks for one GPU by id, safely quoted, and scopes a server by its hostname label', async () => {
    respond = (path) => {
      if (path === '/api/v1/query') return vector([sample('DCGM_FI_DEV_GPU_UTIL', { UUID: 'GPU-1', instance: '10.0.0.7:9400' }, 1)]);
      return { json: { status: 'success', data: { resultType: 'matrix', result: [{ metric: {}, values: [[100, '1'], [130, '2']] }] } } };
    };
    await withApp({}, async (base) => {
      const id = 'GPU-1",evil="x';
      const one = await (await fetch(`${base}/api/history?range=1h&gpu=${encodeURIComponent(id)}`)).json();
      assert.deepEqual(one.series.util, [[100, 1], [130, 2]]);
      const ranged = requests.filter((r) => r.path === '/api/v1/query_range');
      assert.equal(ranged.length, 4);
      assert.ok(ranged.every((r) => r.params.query.includes('UUID="GPU-1\\",evil=\\"x"')));
      assert.equal(ranged[0].params.step, '30');

      // No series carries Hostname here, so the server is matched on instance.
      requests = [];
      await fetch(`${base}/api/history?range=1h&host=${encodeURIComponent('10.0.0.7:9400')}`);
      const scoped = requests.filter((r) => r.path === '/api/v1/query_range');
      assert.equal(scoped.length, 4);
      assert.ok(scoped.every((r) => r.params.query.includes('instance="10.0.0.7:9400"')));
    });
  });

  test('a query Prometheus rejects becomes a 502 with its message', async () => {
    respond = () => ({ status: 422, json: { status: 'error', errorType: 'bad_data', error: 'parse error: unexpected "}"' } });
    await withApp({}, async (base) => {
      const res = await fetch(`${base}/api/snapshot`);
      assert.equal(res.status, 502);
      const { error } = await res.json();
      assert.equal(error.code, 'query_failed');
      assert.match(error.message, /parse error/);
    });
  });

  test('an unreachable Prometheus becomes a 502 that names the address', async () => {
    const app = createApp(loadConfig({ DATA_SOURCE: 'prometheus', PROMETHEUS_URL: 'http://127.0.0.1:1' }));
    const base = await listen(app);
    try {
      const res = await fetch(`${base}/api/snapshot`);
      assert.equal(res.status, 502);
      const { error } = await res.json();
      assert.equal(error.code, 'unreachable');
      assert.match(error.message, /127\.0\.0\.1:1/);
    } finally {
      await close(app);
    }
  });
});

test('promString escapes quotes, backslashes and newlines', () => {
  assert.equal(promString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
});

test('stepFor keeps about 120 points and never goes under 15 seconds', () => {
  assert.equal(stepFor(900), 15);
  assert.equal(stepFor(3600), 30);
  assert.equal(stepFor(86400), 720);
});

test('configuration refuses to start without a Prometheus address', () => {
  assert.throws(() => loadConfig({}), /PROMETHEUS_URL is required/);
  assert.throws(() => loadConfig({ DATA_SOURCE: 'nope' }), /DATA_SOURCE/);
  assert.throws(() => loadConfig({ DATA_SOURCE: 'mock', PORT: 'abc' }), /PORT must be a number/);
});
