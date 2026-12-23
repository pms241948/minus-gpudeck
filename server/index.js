// minus-gpudeck server: a small JSON API over the data source, plus the static UI.
// No dependencies beyond Node.js itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadConfig } from './config.js';
import { createMockSource } from './sources/mock.js';
import { createPrometheusSource } from './sources/prometheus.js';

const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url));

const RANGES = { '15m': 900, '1h': 3600, '6h': 21600, '24h': 86400 };

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'",
};

/** Caches a promise per key for ttlMs, so concurrent viewers share one query. */
function memo(ttlMs, maxEntries = 200) {
  const entries = new Map();
  return (key, load) => {
    const now = Date.now();
    const hit = entries.get(key);
    if (hit && hit.expires > now) return hit.promise;
    if (entries.size >= maxEntries) {
      for (const [k, e] of entries) if (e.expires <= now) entries.delete(k);
      if (entries.size >= maxEntries) entries.clear();
    }
    const promise = load();
    entries.set(key, { promise, expires: now + ttlMs });
    promise.catch(() => entries.delete(key)); // never cache a failure
    return promise;
  };
}

export function createApp(config) {
  const source = config.dataSource === 'mock' ? createMockSource(config) : createPrometheusSource(config);
  const snapshotCache = memo(2000);
  const historyCache = memo(5000);

  function sendJson(res, status, body) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': CONTENT_TYPES['.json'], 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function sendSourceError(res, err) {
    const known = typeof err.code === 'string';
    if (!known) console.error(err);
    sendJson(res, known ? 502 : 500, {
      error: { code: known ? err.code : 'internal', message: known ? err.message : 'Internal error; see the server log.' },
    });
  }

  async function handleApi(url, res) {
    if (url.pathname === '/api/snapshot') {
      try {
        const data = await snapshotCache('snapshot', () => source.snapshot());
        sendJson(res, 200, {
          site: config.siteName,
          source: { type: source.type, target: source.describe() },
          generatedAt: Date.now(),
          refreshSeconds: config.refreshSeconds,
          thresholds: config.thresholds,
          // What the serving rates and latency quantiles are measured over, in seconds.
          windows: { rate: config.serving.rateWindowSeconds, latency: 300 },
          ...data,
        });
      } catch (err) {
        sendSourceError(res, err);
      }
      return;
    }

    if (url.pathname === '/api/history') {
      const range = url.searchParams.get('range') || '1h';
      const gpu = url.searchParams.get('gpu') || '';
      const host = url.searchParams.get('host') || '';
      if (!RANGES[range]) {
        sendJson(res, 400, { error: { code: 'bad_request', message: `range must be one of ${Object.keys(RANGES).join(', ')}` } });
        return;
      }
      if (gpu.length > 200 || host.length > 253) {
        sendJson(res, 400, { error: { code: 'bad_request', message: 'gpu or host is too long' } });
        return;
      }
      try {
        const data = await historyCache(JSON.stringify([range, gpu, host]), () =>
          source.history({ gpu, host, rangeSeconds: RANGES[range] }),
        );
        sendJson(res, 200, { range, gpu: gpu || null, host: host || null, ...data });
      } catch (err) {
        sendSourceError(res, err);
      }
      return;
    }

    if (url.pathname === '/api/serving-history') {
      const range = url.searchParams.get('range') || '1h';
      const model = url.searchParams.get('model') || '';
      const by = url.searchParams.get('by') || '';
      if (!RANGES[range]) {
        sendJson(res, 400, { error: { code: 'bad_request', message: `range must be one of ${Object.keys(RANGES).join(', ')}` } });
        return;
      }
      if (model.length > 300) {
        sendJson(res, 400, { error: { code: 'bad_request', message: 'model is too long' } });
        return;
      }
      if (by && by !== 'model') {
        sendJson(res, 400, { error: { code: 'bad_request', message: 'by must be "model" when given' } });
        return;
      }
      try {
        // by=model answers with one group of series per served model instead of their total.
        const data = await historyCache(JSON.stringify(['serving', range, model, by]), () =>
          source.servingHistory({ model, byModel: by === 'model', rangeSeconds: RANGES[range] }),
        );
        sendJson(res, 200, { range, model: model || null, by: by || null, ...data });
      } catch (err) {
        sendSourceError(res, err);
      }
      return;
    }

    sendJson(res, 404, { error: { code: 'not_found', message: 'No such endpoint' } });
  }

  async function handleStatic(url, res) {
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = normalize(join(WEB_ROOT, rel));
    if (!file.startsWith(WEB_ROOT)) {
      res.writeHead(403, SECURITY_HEADERS).end();
      return;
    }
    try {
      const body = await readFile(file);
      const ext = extname(file);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': CONTENT_TYPES[ext] || 'application/octet-stream',
        'cache-control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  }

  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    } else if (url.pathname.startsWith('/api/')) {
      await handleApi(url, res);
    } else {
      await handleStatic(url, res);
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`minus-gpudeck: ${err.message}`);
    process.exit(1);
  }
  const server = createApp(config);
  server.listen(config.port, config.host, () => {
    const target = config.dataSource === 'mock' ? 'built-in simulator' : config.prometheus.url;
    console.log(`minus-gpudeck listening on http://${config.host}:${config.port} (data source: ${target})`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
