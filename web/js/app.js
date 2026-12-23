// minus-gpudeck UI. Polls the server, keeps a small state object, and renders
// from it. GPU cells and charts are built once and then moved to new readings.
// All text that comes from the servers (hostnames, commands, user names, model
// names) goes in through textContent, never as markup.
import { applyStatic, getLang, initLang, setLang, t } from './i18n.js';
import * as fmt from './format.js';
import { lineChart, niceMax, niceTicks, sparkline } from './chart.js';
import { createFlow } from './flow.js';
import { flash, growBar, initMotion, motionForcedOff, motionLevel, motionOn, onMotionChange, setMotion, setNumber, syncList } from './motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  return el;
}

function s(tag, attrs = {}, text) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

function icon(name) {
  const svg = s('svg', { 'aria-hidden': 'true' });
  svg.append(s('use', { href: `#i-${name}` }));
  return svg;
}

function stored(key, fallback, allowed) {
  try {
    const v = localStorage.getItem(`gpudeck.${key}`);
    return v !== null && (!allowed || allowed.includes(v)) ? v : fallback;
  } catch {
    return fallback;
  }
}

function store(key, value) {
  try {
    localStorage.setItem(`gpudeck.${key}`, value);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
}

/** Rebuild part of the page without dropping keyboard focus from it. */
function keepFocus(host, rebuild) {
  const active = document.activeElement;
  const key = active && host.contains(active) ? active.dataset.fkey : null;
  rebuild();
  if (key) host.querySelector(`[data-fkey="${CSS.escape(key)}"]`)?.focus();
}

const RANGES = ['15m', '1h', '6h', '24h'];
/** Each served model gets its own line while there is a color for each. */
const MAX_SERIES = 8;

const state = {
  snapshot: null,
  receivedAt: null,
  error: null,
  range: stored('range', '1h', RANGES),
  // What the serving charts follow: one served model, or all of them.
  model: null,
  // What the GPU charts follow: everything, one server or one GPU.
  gpuFocus: { type: 'all' },
  tab: 'servers',
  cellMetric: stored('cells', 'util', ['util', 'mem', 'temp']),
  asTable: { serving: false, gpu: false },
  sort: {
    gpus: { key: 'host', dir: 'asc' },
    processes: { key: 'mem', dir: 'desc' },
  },
  // fleet: every GPU together. gpu: the server or GPU in focus. serving: every model on its own.
  history: {
    fleet: { key: null, data: null },
    gpu: { key: null, data: null },
    serving: { key: null, data: null },
  },
};

// ---------- data ----------

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
  return body;
}

const hasServing = () => Boolean(state.snapshot?.serving);

/** What each history should hold right now; null where none is wanted. */
function historyKeys() {
  const { gpuFocus, range } = state;
  return {
    fleet: range,
    gpu: gpuFocus.type === 'all' ? null : `${range}|${gpuFocus.type}|${gpuFocus.type === 'gpu' ? gpuFocus.id : gpuFocus.host}`,
    serving: hasServing() ? range : null,
  };
}

function historyUrl(name) {
  const params = new URLSearchParams({ range: state.range });
  if (name === 'serving') {
    params.set('by', 'model');
    return `/api/serving-history?${params}`;
  }
  if (name === 'gpu') {
    if (state.gpuFocus.type === 'gpu') params.set('gpu', state.gpuFocus.id);
    else params.set('host', state.gpuFocus.host);
  }
  return `/api/history?${params}`;
}

async function loadHistory() {
  if (!state.snapshot) return;
  const keys = historyKeys();
  await Promise.all(
    Object.entries(keys).map(async ([name, key]) => {
      if (key === null) return;
      try {
        const data = await getJson(historyUrl(name));
        if (historyKeys()[name] === key) state.history[name] = { key, data };
      } catch {
        // The last charts stay on screen; the snapshot request reports the outage.
      }
    }),
  );
}

/** The history that matches what is in focus now, or null while it loads. */
const fresh = (name) => (state.history[name].key !== null && state.history[name].key === historyKeys()[name] ? state.history[name].data : null);

let timer = null;

async function refresh() {
  clearTimeout(timer);
  if (document.hidden) return; // resumes on visibilitychange
  try {
    state.snapshot = await getJson('/api/snapshot');
    state.receivedAt = Date.now();
    state.error = null;
  } catch (err) {
    state.error = err.message;
  }
  render();
  if (!state.error) heartbeat();
  await loadHistory();
  renderTrends();
  timer = setTimeout(refresh, (state.snapshot?.refreshSeconds ?? 5) * 1000);
}

/** Re-render now, then again once the history for the new focus has arrived. */
function focusChanged() {
  render();
  loadHistory().then(renderTrends);
}

function setGpuFocus(focus) {
  state.gpuFocus = focus;
  focusChanged();
}

/** Clicking the thing already in focus returns to the overview. */
function toggleGpuFocus(focus) {
  const same = focus.type === state.gpuFocus.type && Object.keys(focus).every((k) => focus[k] === state.gpuFocus[k]);
  setGpuFocus(same ? { type: 'all' } : focus);
}

function setModel(name) {
  state.model = name;
  focusChanged();
}

// ---------- derived data ----------

const allGpus = () => state.snapshot.servers.flatMap((server) => server.gpus);
const sum = (list, pick) => list.reduce((acc, item) => acc + (pick(item) ?? 0), 0);
const servedModels = () => state.snapshot.serving?.models || [];
const focusModel = () => (state.model === null ? null : servedModels().find((m) => m.name === state.model));

function focusGpus() {
  const focus = state.gpuFocus;
  if (focus.type === 'gpu') return allGpus().filter((g) => g.id === focus.id);
  if (focus.type === 'server') return allGpus().filter((g) => g.host === focus.host);
  return allGpus();
}

function aggregate(gpus) {
  const temps = gpus.map((g) => g.temp).filter((v) => v !== null);
  return {
    count: gpus.length,
    active: gpus.filter((g) => g.state === 'active').length,
    util: gpus.length ? sum(gpus, (g) => g.util) / gpus.length : null,
    memUsed: sum(gpus, (g) => g.memUsed),
    memTotal: sum(gpus, (g) => g.memTotal),
    temp: temps.length ? Math.max(...temps) : null,
    power: sum(gpus, (g) => g.power),
  };
}

const modelsOf = (gpus) => [...new Set(gpus.map((g) => g.model).filter(Boolean))].join(', ');
/** "Qwen/Qwen2.5-72B-Instruct" reads as "Qwen2.5-72B-Instruct" where space is short. */
const shortModel = (name) => name.slice(name.lastIndexOf('/') + 1) || name;
const span = (seconds) => (seconds % 60 === 0 ? t('span.min', { n: seconds / 60 }) : t('span.sec', { n: seconds }));

/** Models keep the color of their place in the list, which is sorted by name. */
const colored = () => servedModels().length <= MAX_SERIES;
const modelColor = (name) => (colored() ? `s${servedModels().findIndex((m) => m.name === name) + 1}` : 's1');

/** A focused GPU, server or model can leave between readings. */
function validateFocus() {
  if (state.model !== null && !focusModel()) state.model = null;
  if (state.gpuFocus.type !== 'all' && !focusGpus().length) state.gpuFocus = { type: 'all' };
}

// ---------- header ----------

function renderRange() {
  const host = $('range');
  const signature = `${state.range}|${getLang()}`;
  if (host.dataset.signature === signature) return;
  host.dataset.signature = signature;
  host.setAttribute('aria-label', t('range.label'));
  keepFocus(host, () =>
    host.replaceChildren(
      ...RANGES.map((range) =>
        h('button', {
          type: 'button',
          text: t(`range.${range}`),
          'aria-pressed': String(range === state.range),
          dataset: { fkey: `range:${range}` },
          onclick: () => {
            if (range === state.range) return;
            state.range = range;
            store('range', range);
            focusChanged();
          },
        }),
      ),
    ),
  );
}

function renderHeader() {
  const snap = state.snapshot;
  $('site-name').textContent = snap?.site || '';
  document.title = snap?.site ? `${snap.site} – minus-gpudeck` : 'minus-gpudeck';
  renderRange();

  const link = $('link-status');
  let dot = link.querySelector('.link-dot');
  let text = link.querySelector('.link-text');
  if (!dot) {
    dot = h('span', { class: 'link-dot' });
    text = h('span', { class: 'link-text' });
    link.append(dot, text);
  }
  if (!snap && !state.error) {
    link.dataset.state = 'loading';
    text.textContent = t('source.loading');
  } else if (state.error) {
    link.dataset.state = 'error';
    text.textContent = t('source.failed');
  } else {
    link.dataset.state = 'ok';
    text.textContent = t(`source.${snap.source.type}`);
  }
  link.title = snap?.source.target || '';
  $('lang-select').value = getLang();
  const motion = $('motion-select');
  motion.value = motionLevel();
  motion.disabled = motionForcedOff();
  motion.title = motionForcedOff() ? t('motion.reduced') : '';
}

/** One quiet pulse on the status light for every reading that arrives. */
function heartbeat() {
  const dot = $('link-status').querySelector('.link-dot');
  if (!dot) return;
  dot.classList.remove('beat');
  void dot.offsetWidth; // restart the animation
  dot.classList.add('beat');
}

function tickClock() {
  $('clock').textContent = fmt.clock(Date.now() / 1000, { withSeconds: true });
}

function renderBanner() {
  const banner = $('banner');
  if (!state.error) {
    banner.hidden = true;
    return;
  }
  const detail = [state.error];
  if (state.snapshot) detail.push(t('error.stale', { time: fmt.clock(state.receivedAt / 1000, { withSeconds: true }) }));
  banner.replaceChildren(icon('critical'), h('div', {}, h('strong', { text: t('error.title') }), detail.map((text) => h('span', { text }))));
  banner.hidden = false;
}

// ---------- what needs attention ----------

function attentionRows() {
  const snap = state.snapshot;
  const rows = [];
  const gpuName = (g) => `${g.host} / GPU ${g.index}`;
  for (const g of allGpus()) {
    if (g.hot) rows.push({ icon: 'critical', name: gpuName(g), text: t('attention.hot', { temp: fmt.temp(g.temp) }), act: () => setGpuFocus({ type: 'gpu', id: g.id }) });
  }
  for (const m of servedModels()) {
    if (m.queued) {
      rows.push({
        icon: 'warning',
        name: shortModel(m.name),
        text: t('attention.queue', { n: fmt.count(m.waiting) }),
        title: t('attention.queue.long', { n: fmt.count(m.waiting), ttft: fmt.duration(m.ttftP95) }),
        act: () => setModel(m.name),
      });
    }
  }
  for (const g of allGpus()) {
    if (g.state === 'idle') {
      rows.push({
        icon: 'warning',
        name: gpuName(g),
        text: t('attention.idle', { mem: fmt.bytes(g.memUsed) }),
        title: t('attention.idle.long', { mem: fmt.bytes(g.memUsed), min: snap.thresholds.idleWindowMinutes }),
        act: () => setGpuFocus({ type: 'gpu', id: g.id }),
      });
    }
  }
  return rows;
}

function renderAttention() {
  const host = $('attention');
  const rows = attentionRows();
  host.dataset.level = rows.some((row) => row.icon === 'critical') ? 'critical' : rows.length ? 'warning' : 'ok';
  let [title, ok, list] = host.children;
  if (!title) {
    title = h('h2', { id: 'attention-title' });
    ok = h('p', { class: 'attention-ok' });
    list = h('ul', { class: 'attention-list' });
    host.append(title, ok, list);
  }
  title.replaceChildren(t('attention.title'), ...(rows.length ? [h('span', { class: 'count num', text: String(rows.length) })] : []));
  ok.replaceChildren(icon('ok'), t('attention.none'));
  ok.hidden = rows.length > 0;
  // Rows keep their element from one reading to the next, so only new ones slide in.
  keepFocus(list, () =>
    syncList(
      list,
      rows.map((row) => ({ ...row, key: `${row.icon}:${row.name}` })),
      (row, existing) => {
        const li = existing || h('li');
        li.replaceChildren(h('button', { type: 'button', class: 'advisory', title: row.title || null, dataset: { fkey: `att:${row.key}` }, onclick: row.act }, icon(row.icon), mono(row.name), h('span', { text: row.text })));
        return li;
      },
    ),
  );
}

// ---------- headline figures ----------

/** Fold the series of several groups into one: their sum, or their highest value. */
function combine(seriesList, how) {
  const byTime = new Map();
  for (const points of seriesList) {
    for (const [time, value] of points) {
      if (!Number.isFinite(value)) continue;
      const prev = byTime.get(time);
      byTime.set(time, prev === undefined ? value : how === 'max' ? Math.max(prev, value) : prev + value);
    }
  }
  return [...byTime].sort((a, b) => a[0] - b[0]);
}

const combineValues = (values, how) => (values.length ? (how === 'max' ? Math.max(...values) : values.reduce((a, b) => a + b, 0)) : null);

const kpiTiles = new Map(); // tile key -> its elements

function buildKpi() {
  const tile = { label: h('dt'), flag: h('span', { class: 'kpi-flag' }), figure: h('span'), unit: h('small'), sub: h('dd', { class: 'kpi-sub' }), trend: h('dd', { class: 'kpi-trend' }), dot: h('i', { class: 'now-dot', hidden: true }), spark: null, flagName: null };
  tile.trend.append(tile.dot);
  tile.el = h('div', { class: 'kpi' }, tile.label, h('dd', { class: 'kpi-figure' }, tile.flag, tile.figure, tile.unit), tile.sub, tile.trend);
  return tile;
}

/** d: { key, label, value, format, unit, sub, flag, points, min, max } */
function updateKpi(tile, d) {
  tile.label.textContent = d.label;
  if (tile.flagName !== (d.flag || null)) {
    tile.flagName = d.flag || null;
    tile.flag.replaceChildren(...(d.flag ? [icon(d.flag)] : []));
  }
  if (setNumber(tile.figure, d.value, d.format)) flash(tile.figure, 'changed');
  tile.unit.textContent = d.unit || '';
  tile.sub.textContent = d.sub;
  tile.sub.title = d.sub;
  const spark = sparkline(d.points || [], d.min, d.max);
  if (tile.spark) tile.spark.replaceWith(spark);
  else tile.trend.prepend(spark);
  tile.spark = spark;
  // The marker for "now" sits on the end of the trend line.
  tile.dot.hidden = spark.dataset.end === undefined;
  if (!tile.dot.hidden) tile.dot.style.top = `calc(3px + ${spark.dataset.end} * (100% - 3px))`;
}

function renderKpis() {
  const snap = state.snapshot;
  const g = snap.summary;
  const { hotTemp, queueWarn } = snap.thresholds;
  const some = g.gpus > 0;
  const mem = fmt.bytesParts(g.memUsed, g.memTotal);
  const power = fmt.wattsParts(g.power);
  const whole = (v) => (Number.isFinite(v) ? String(Math.round(v)) : '–');
  // Sparklines keep the last history while the next one loads.
  const fleet = state.history.fleet.data?.series || {};
  const groups = [];

  if (snap.serving) {
    const v = snap.serving.summary;
    const models = snap.serving.models;
    const trend = (key, how) => combine((state.history.serving.data?.groups || []).map((group) => group.series[key] || []), how);
    const slowest = models.filter((m) => m.ttftP95 !== null).sort((a, b) => b.ttftP95 - a.ttftP95)[0];
    groups.push([
      { key: 'output', label: t('kpi.output'), value: v.outputTps, format: fmt.rate, unit: 'tok/s', sub: t('kpi.output.sub', { rate: fmt.rate(v.promptTps) }), points: trend('outputTps') },
      { key: 'running', label: t('kpi.running'), value: v.running, format: fmt.count, sub: t('kpi.running.sub', { rate: fmt.rate(v.requestsPerSecond) }), points: trend('running') },
      {
        key: 'waiting',
        label: t('kpi.waiting'),
        value: v.waiting,
        format: fmt.count,
        sub: v.queued ? t('kpi.waiting.queued', { n: v.queued, models: v.models, limit: queueWarn }) : t('kpi.waiting.ok', { models: v.models, limit: queueWarn }),
        flag: v.queued ? 'warning' : null,
        points: trend('waiting'),
      },
      { key: 'ttft', label: t('kpi.ttft'), value: slowest?.ttftP95 ?? null, format: fmt.duration, sub: slowest ? shortModel(slowest.name) : '', points: trend('ttft', 'max') },
    ]);
  }

  groups.push([
    { key: 'util', label: t('kpi.util'), value: some ? g.utilAvg : null, format: whole, unit: '%', sub: t('kpi.util.sub', { active: g.active, gpus: g.gpus }), points: fleet.util, max: 100 },
    {
      key: 'mem',
      label: t('kpi.mem'),
      value: some ? g.memUsed : null,
      format: (v) => (Number.isFinite(v) ? fmt.bytesParts(v, g.memTotal).used : '–'),
      unit: mem.total ? `/ ${mem.total} ${mem.unit}` : mem.unit,
      sub: some && g.memTotal ? t('kpi.mem.sub', { pct: fmt.pct((100 * g.memUsed) / g.memTotal) }) : '',
      points: fleet.mem,
      max: g.memTotal || undefined,
    },
    {
      key: 'temp',
      label: t('kpi.temp'),
      value: g.tempMax,
      format: whole,
      unit: '°C',
      sub: g.hot ? t('kpi.temp.hot', { n: g.hot, limit: fmt.temp(hotTemp) }) : t('kpi.temp.ok', { limit: fmt.temp(hotTemp) }),
      flag: g.hot ? 'critical' : null,
      points: fleet.temp,
      min: 20,
    },
    { key: 'power', label: t('kpi.power'), value: some ? g.power : null, format: (v) => (Number.isFinite(v) ? fmt.wattsParts(v).value : '–'), unit: power.unit, sub: some ? t('kpi.power.sub', { watts: fmt.watts(g.power / g.gpus) }) : '', points: fleet.power },
  ]);

  // Tiles are built once and then updated, so a figure can count up to its new value.
  const host = $('kpis');
  const signature = groups.map((group) => group.map((d) => d.key).join(',')).join('|');
  if (host.dataset.signature !== signature) {
    host.dataset.signature = signature;
    kpiTiles.clear();
    host.replaceChildren(
      ...groups.map((group) =>
        h(
          'dl',
          { class: 'kpi-group' },
          group.map((d) => {
            const tile = buildKpi();
            kpiTiles.set(d.key, tile);
            return tile.el;
          }),
        ),
      ),
    );
  }
  for (const d of groups.flat()) updateKpi(kpiTiles.get(d.key), d);
}

// ---------- shared pieces ----------

function stateCell(gpuState, hot) {
  const parts = [];
  if (gpuState === 'idle') parts.push(h('span', { class: 'state' }, icon('warning'), t('state.idle')));
  else if (gpuState === 'free') parts.push(h('span', { class: 'state' }, h('span', { class: 'state-dot free' }), t('state.free')));
  else parts.push(h('span', { class: 'state' }, h('span', { class: 'state-dot' }), t('state.active')));
  if (hot) parts.push(h('span', { class: 'state' }, icon('critical'), t('state.hot')));
  return h('span', { class: 'states' }, parts);
}

const mono = (text) => h('span', { class: 'mono', text });

/** A pulsing mark around a status icon, for the few things that should catch the eye. */
function beacon(level) {
  const el = h('span', { class: 'beacon', 'data-level': level }, icon(level));
  // Rebuilt marks join the rhythm of the ones already on screen.
  el.style.setProperty('--phase', `-${Math.round(performance.now() % 2200)}ms`);
  return el;
}

/** key names the bar across renders, so it can glide from its last width. */
function meterCell(value, max, label, key) {
  const bar = h('i');
  const percent = max > 0 ? Math.min(100, Math.max(0, ((value ?? 0) / max) * 100)) : 0;
  if (key) growBar(bar, key, percent);
  else bar.style.width = `${percent}%`;
  return h('span', { class: 'cell-meter' }, h('span', { class: 'meter' }, bar), h('span', { class: 'num', text: label }));
}

function emptyState(title, text) {
  return h('div', { class: 'empty' }, h('strong', { text: title }), text && h('span', { text }));
}

// ---------- model serving ----------

function renderModels() {
  const snap = state.snapshot;
  const host = $('models');
  const note = $('serving-note');
  if (!snap.serving) {
    note.textContent = '';
    host.replaceChildren(emptyState(t('serving.none.title'), t('serving.none.body')));
    return;
  }
  note.textContent = t('serving.note', { rate: span(snap.windows.rate), latency: span(snap.windows.latency) });
  const { models } = snap.serving;
  const peak = Math.max(1, ...models.map((m) => m.outputTps ?? 0));
  const th = (key, cls) => h('th', { scope: 'col', class: cls, text: t(key) });
  const table = h(
    'table',
    { class: 'models' },
    h(
      'thead',
      {},
      h('tr', {}, th('col.servedModel'), th('col.outputTps', 'r c-tps'), th('col.running', 'r c-n'), th('col.waiting', 'r c-wait'), th('col.ttft', 'r c-lat'), th('col.e2e', 'r c-lat c-e2e'), th('col.kv', 'r c-kv')),
    ),
    h(
      'tbody',
      {},
      models.map((m) =>
        h(
          'tr',
          { class: state.model === m.name ? 'selected' : null, 'data-click': m.name },
          h(
            'td',
            {},
            h(
              'div',
              { class: 'model-name' },
              colored() && h('span', { class: `key ${modelColor(m.name)}` }),
              h('button', { type: 'button', class: 'row-btn', text: shortModel(m.name), title: m.name, 'aria-pressed': String(state.model === m.name), dataset: { fkey: `model:${m.name}` } }),
              m.replicas > 1 && h('small', { text: `×${m.replicas}`, title: t('serving.replicas', { n: m.replicas }) }),
            ),
          ),
          h('td', { class: 'r c-tps' }, meterCell(m.outputTps, peak, fmt.rate(m.outputTps), `tps:${m.name}`)),
          h('td', { class: 'r c-n num', text: fmt.count(m.running) }),
          h('td', { class: 'r c-wait' }, h('span', { class: 'with-flag num' }, m.queued && beacon('warning'), fmt.count(m.waiting))),
          h('td', { class: 'r c-lat num', text: fmt.duration(m.ttftP95) }),
          h('td', { class: 'r c-lat c-e2e num', text: fmt.duration(m.e2eP95) }),
          h('td', { class: 'r c-kv' }, meterCell(m.kvCache, 100, fmt.pct(m.kvCache), `kv:${m.name}`)),
        ),
      ),
    ),
  );
  keepFocus(host, () => host.replaceChildren(h('div', { class: 'table-wrap' }, table)));
}

// ---------- request flow ----------

let flow = null;

/** One lane of moving dots per model; only with the effects on. */
function renderFlow() {
  const host = $('flow');
  const show = motionOn() && hasServing();
  host.hidden = !show;
  if (!show) {
    flow?.stop();
    return;
  }
  flow ??= createFlow(host, (name) => setModel(state.model === name ? null : name));
  flow.update({
    models: servedModels().map((m) => ({
      name: m.name,
      label: shortModel(m.name),
      swatch: colored() ? modelColor(m.name) : '',
      color: colored() ? `--${modelColor(m.name)}` : '--accent',
      running: m.running,
      waiting: m.waiting,
      outputTps: m.outputTps,
      rate: `${fmt.rate(m.outputTps)} tok/s`,
    })),
    selected: state.model,
    limit: state.snapshot.thresholds.queueWarn,
    text: { title: t('flow.title'), waiting: t('flow.waiting'), limit: t('flow.limit', { limit: state.snapshot.thresholds.queueWarn }), running: t('flow.running'), rate: t('flow.rate') },
  });
  flow.start();
}

// ---------- GPU servers ----------

const cells = new Map(); // GPU id -> its cell

/** What a GPU cell prints and how full it is drawn, for the chosen reading. */
function cellReading(g) {
  if (state.cellMetric === 'mem') {
    const pct = g.memTotal && g.memUsed !== null ? (100 * g.memUsed) / g.memTotal : null;
    return { text: pct === null ? '–' : String(Math.round(pct)), level: (pct ?? 0) / 100 };
  }
  if (state.cellMetric === 'temp') {
    // The scale runs from a cold GPU (30°C) to one past its limit (90°C).
    return { text: g.temp === null ? '–' : String(Math.round(g.temp)), level: g.temp === null ? 0 : (g.temp - 30) / 60 };
  }
  return { text: g.util === null ? '–' : String(Math.round(g.util)), level: (g.util ?? 0) / 100 };
}

function gpuAriaLabel(g) {
  const parts = [`${g.host} GPU ${g.index}`, t(`state.${g.state}`), `${t('col.util')} ${fmt.pct(g.util)}`, `${t('col.mem')} ${fmt.bytesOf(g.memUsed, g.memTotal)}`, `${t('col.temp')} ${fmt.temp(g.temp)}`];
  if (g.hot) parts.push(t('state.hot'));
  return parts.join(', ');
}

function buildCell(g, order) {
  const value = h('span', { class: 'num' });
  const flag = h('span', { class: 'cell-flag' });
  const el = h('button', { type: 'button', class: 'cell', dataset: { gpu: g.id, fkey: `cell:${g.id}` } }, value, flag);
  el.style.setProperty('--i', String(order)); // its turn when the cells first appear
  for (const type of ['pointerenter', 'focus']) el.addEventListener(type, () => showGpuTip(el));
  for (const type of ['pointerleave', 'blur']) el.addEventListener(type, hideTip);
  return { el, value, flag, flagName: null, level: null, metric: null };
}

function updateCell(cell, g) {
  const reading = cellReading(g);
  cell.el.dataset.state = g.state;
  const level = Math.min(1, Math.max(0, reading.level));
  // A reading that moved by 15% of the scale since the last one is marked once.
  if (cell.metric === state.cellMetric && cell.level !== null && Math.abs(level - cell.level) >= 0.15) flash(cell.el, 'bump');
  cell.level = level;
  cell.metric = state.cellMetric;
  cell.el.style.setProperty('--level', level.toFixed(3));
  cell.el.setAttribute('aria-pressed', String(state.gpuFocus.type === 'gpu' && state.gpuFocus.id === g.id));
  cell.el.setAttribute('aria-label', gpuAriaLabel(g));
  cell.value.textContent = reading.text;
  const flagName = g.hot ? 'critical' : g.state === 'idle' ? 'warning' : null;
  if (cell.flagName !== flagName) {
    cell.flagName = flagName;
    cell.flag.replaceChildren(...(flagName === 'critical' ? [beacon('critical')] : flagName ? [icon('warning')] : []));
  }
}

function renderFleet(host) {
  const snap = state.snapshot;
  if (!snap.summary.gpus) {
    cells.clear();
    host.dataset.signature = '';
    host.replaceChildren(emptyState(t('empty.noGpus.title'), t('empty.noGpus.body', { metric: 'DCGM_FI_DEV_GPU_UTIL' })));
    return;
  }

  // Rebuild only when the set of GPUs changes; otherwise update the cells in
  // place, so focus, hover and the color transitions carry on.
  const signature = `${getLang()}|${snap.servers.map((server) => `${server.host}:${server.gpus.map((g) => g.id).join(',')}`).join('|')}`;
  if (host.dataset.signature !== signature) {
    host.dataset.signature = signature;
    cells.clear();
    const th = (key, cls) => h('th', { scope: 'col', class: cls, text: t(key) });
    host.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'fleet' },
          h('thead', {}, h('tr', {}, th('col.host'), h('th', { scope: 'col', class: 'c-cells' }), th('col.utilAvg', 'r'), th('col.mem', 'r c-mem'), th('col.tempMax', 'r'), th('col.power', 'r c-power'))),
          h(
            'tbody',
            {},
            snap.servers.map((server) => {
              const row = h('div', { class: 'cells' });
              for (const g of server.gpus) {
                const cell = buildCell(g, cells.size);
                cells.set(g.id, cell);
                row.append(cell.el);
              }
              const figure = (cls) => h('td', { class: `r num ${cls || ''}`.trim() });
              return h(
                'tr',
                { dataset: { host: server.host } },
                h(
                  'td',
                  { class: 'c-host' },
                  h('button', { type: 'button', class: 'row-btn mono', text: server.host, title: t('fleet.focus', { host: server.host }), dataset: { fkey: `host:${server.host}` } }),
                  h('span', { class: 'host-model' }),
                ),
                h('td', { class: 'c-cells' }, row),
                figure(),
                figure('c-mem'),
                figure(),
                figure('c-power'),
              );
            }),
          ),
        ),
      ),
    );
  }

  host.querySelector('th.c-cells').textContent = t(`fleet.cells.${state.cellMetric}`);
  for (const server of snap.servers) {
    const row = host.querySelector(`tr[data-host="${CSS.escape(server.host)}"]`);
    const a = aggregate(server.gpus);
    const selected = state.gpuFocus.type === 'server' && state.gpuFocus.host === server.host;
    row.classList.toggle('selected', selected);
    row.querySelector('.row-btn').setAttribute('aria-pressed', String(selected));
    const model = modelsOf(server.gpus);
    row.querySelector('.host-model').textContent = model ? `${model} × ${server.gpus.length}` : '';
    const [util, mem, temp, power] = row.querySelectorAll('td.num');
    util.textContent = fmt.pct(a.util);
    mem.textContent = fmt.bytesOf(a.memUsed, a.memTotal);
    temp.textContent = fmt.temp(a.temp);
    power.textContent = fmt.watts(a.power);
    for (const g of server.gpus) updateCell(cells.get(g.id), g);
  }
}

/**
 * columns: [{ key, label, align, sort: row => value, cell: row => Node|string, wrap }]
 * rowProps(row) -> { click: GPU id, selected }
 */
function renderTable(host, tableName, columns, rows, rowProps) {
  const sort = state.sort[tableName];
  const column = columns.find((c) => c.key === sort.key && c.sort);
  if (column) {
    const direction = sort.dir === 'asc' ? 1 : -1;
    const collator = new Intl.Collator('en', { numeric: true });
    rows = [...rows].sort((a, b) => {
      const va = column.sort(a);
      const vb = column.sort(b);
      const order = typeof va === 'number' && typeof vb === 'number' ? va - vb : collator.compare(String(va), String(vb));
      return order * direction;
    });
  }

  const head = h(
    'tr',
    {},
    columns.map((c) => {
      const th = h('th', { class: c.align === 'right' ? 'r' : null, scope: 'col' });
      if (!c.sort) {
        th.textContent = c.label;
        return th;
      }
      const active = sort.key === c.key;
      th.setAttribute('aria-sort', active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      const button = h('button', { type: 'button', class: 'sort', 'data-dir': active ? sort.dir : null, dataset: { fkey: `sort:${c.key}` } }, c.label, icon('sort'));
      button.addEventListener('click', () => {
        const numeric = rows.length > 0 && typeof c.sort(rows[0]) === 'number';
        state.sort[tableName] = active ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: numeric ? 'desc' : 'asc' };
        renderServers();
      });
      th.append(button);
      return th;
    }),
  );

  const body = rows.map((row) => {
    const props = rowProps(row);
    return h(
      'tr',
      { class: props.selected ? 'selected' : null, 'data-click': props.click || null },
      columns.map((c) => h('td', { class: [c.align === 'right' ? 'r' : '', c.wrap ? 'wrap' : ''].join(' ').trim() || null }, c.cell(row))),
    );
  });
  keepFocus(host, () => host.replaceChildren(h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, head), h('tbody', {}, body)))));
}

/** Processes and GPUs follow the focus: one GPU, one server, or everything. */
function scopedProcesses() {
  const focus = state.gpuFocus;
  const all = state.snapshot.processes || [];
  if (focus.type === 'gpu') return all.filter((p) => p.gpuId === focus.id);
  if (focus.type === 'server') return all.filter((p) => p.host === focus.host);
  return all;
}

const scopedGpus = () => (state.gpuFocus.type === 'server' ? focusGpus() : allGpus());
const hostSort = (row, index) => `${row.host} ${String(index ?? 0).padStart(3, '0')}`;

function renderGpuTable(body) {
  const snap = state.snapshot;
  const focusedGpu = state.gpuFocus.type === 'gpu' ? state.gpuFocus.id : null;
  const stateOrder = { active: 0, idle: 1, free: 2 };
  renderTable(
    body,
    'gpus',
    [
      { key: 'host', label: t('col.host'), sort: (g) => hostSort(g, g.index), cell: (g) => mono(g.host) },
      { key: 'gpu', label: t('col.gpu'), cell: (g) => h('button', { type: 'button', class: 'row-btn', 'aria-label': gpuAriaLabel(g), dataset: { fkey: `gpu:${g.id}` } }, h('span', { class: 'chip', text: String(g.index) })) },
      { key: 'state', label: t('col.state'), sort: (g) => stateOrder[g.state], cell: (g) => stateCell(g.state, g.hot) },
      { key: 'util', label: t('col.util'), sort: (g) => g.util ?? -1, cell: (g) => meterCell(g.util, 100, fmt.pct(g.util), `util:${g.id}`) },
      { key: 'mem', label: t('col.mem'), align: 'right', sort: (g) => g.memUsed ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.bytesOf(g.memUsed, g.memTotal) }) },
      { key: 'temp', label: t('col.temp'), align: 'right', sort: (g) => g.temp ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.temp(g.temp) }) },
      { key: 'power', label: t('col.power'), align: 'right', sort: (g) => g.power ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.watts(g.power) }) },
      ...(snap.processes ? [{ key: 'processes', label: t('col.processes'), align: 'right', sort: (g) => g.processCount ?? 0, cell: (g) => h('span', { class: 'num', text: String(g.processCount ?? 0) }) }] : []),
    ],
    scopedGpus(),
    (g) => ({ click: g.id, selected: g.id === focusedGpu }),
  );
}

function renderProcessTable(body) {
  const snap = state.snapshot;
  if (!snap.processes) {
    body.replaceChildren(emptyState(t('empty.noProcesses.title'), t('empty.noProcesses.body')));
    return;
  }
  const processes = scopedProcesses();
  if (!processes.length) {
    body.replaceChildren(emptyState(state.gpuFocus.type === 'all' ? t('empty.noProcessesNow') : t('proc.none'), ''));
    return;
  }
  const focusedGpu = state.gpuFocus.type === 'gpu' ? state.gpuFocus.id : null;
  renderTable(
    body,
    'processes',
    [
      { key: 'host', label: t('col.host'), sort: (p) => hostSort(p, p.gpuIndex), cell: (p) => mono(p.host || '–') },
      { key: 'gpu', label: t('col.gpu'), cell: (p) => h('span', { class: 'chip', text: String(p.gpuIndex ?? '–') }) },
      { key: 'pid', label: t('col.pid'), sort: (p) => p.pid, cell: (p) => h('span', { class: 'mono num', text: String(p.pid) }) },
      { key: 'user', label: t('col.user'), sort: (p) => p.user, cell: (p) => mono(p.user || '–') },
      { key: 'command', label: t('col.command'), sort: (p) => p.command, wrap: true, cell: (p) => h('button', { type: 'button', class: 'row-btn mono', text: p.command || '–', dataset: { fkey: `proc:${p.gpuId}/${p.pid}` } }) },
      { key: 'mem', label: t('col.mem'), align: 'right', sort: (p) => p.memUsed ?? -1, cell: (p) => h('span', { class: 'num', text: fmt.bytes(p.memUsed) }) },
    ],
    processes,
    (p) => ({ click: p.gpuIndex === null ? null : p.gpuId, selected: p.gpuId === focusedGpu }),
  );
}

function renderTabs() {
  const snap = state.snapshot;
  const counts = { servers: snap.servers.length, gpus: scopedGpus().length, processes: snap.processes ? scopedProcesses().length : null };
  for (const [name, count] of Object.entries(counts)) {
    const tab = $(`tab-${name}`);
    tab.setAttribute('aria-selected', String(state.tab === name));
    tab.replaceChildren(t(`tab.${name}`), count === null ? '' : h('span', { class: 'num', text: String(count) }));
  }
}

/** What the cells print, with the scale their shade follows. */
function renderServerTools() {
  const tools = $('servers-tools');
  const signature = [state.tab, state.cellMetric, getLang()].join('|');
  if (tools.dataset.signature === signature) return;
  tools.dataset.signature = signature;
  if (state.tab !== 'servers') {
    tools.replaceChildren();
    return;
  }
  const [low, high] = state.cellMetric === 'temp' ? ['30', '90°C'] : ['0', '100%'];
  keepFocus(tools, () =>
    tools.replaceChildren(
      h('span', { class: 'scale', 'aria-hidden': 'true' }, h('span', { class: 'num', text: low }), h('i'), h('span', { class: 'num', text: high })),
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': t('cells.label') },
        ['util', 'mem', 'temp'].map((metric) =>
          h('button', {
            type: 'button',
            text: t(`cells.${metric}`),
            'aria-pressed': String(metric === state.cellMetric),
            dataset: { fkey: `cells:${metric}` },
            onclick: () => {
              if (metric === state.cellMetric) return;
              state.cellMetric = metric;
              store('cells', metric);
              renderServers();
            },
          }),
        ),
      ),
    ),
  );
}

function renderServers() {
  renderTabs();
  renderServerTools();
  const body = $('servers');
  if (body.dataset.tab !== state.tab) {
    body.dataset.tab = state.tab;
    body.dataset.signature = '';
    cells.clear();
    body.replaceChildren();
  }
  if (state.tab === 'servers') renderFleet(body);
  else if (state.tab === 'gpus') renderGpuTable(body);
  else renderProcessTable(body);
}

// ---------- tooltip ----------

let tipTarget = null;

function placeTip(left, top, flipTop) {
  const tip = $('tip');
  tip.hidden = false;
  const size = tip.getBoundingClientRect();
  left = Math.max(8, Math.min(window.innerWidth - size.width - 8, left - size.width / 2));
  if (top - size.height - 8 >= 8) top = top - size.height - 8;
  else top = flipTop + 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function showGpuTip(el) {
  const g = allGpus().find((gpu) => gpu.id === el.dataset.gpu);
  if (!g) return;
  tipTarget = el;
  const rows = [
    [t('col.util'), fmt.pct(g.util)],
    [t('col.mem'), fmt.bytesOf(g.memUsed, g.memTotal)],
    [t('col.temp'), fmt.temp(g.temp)],
    [t('col.power'), fmt.watts(g.power)],
  ];
  if (g.processCount !== null) rows.push([t('col.processes'), String(g.processCount)]);
  $('tip').replaceChildren(
    h('div', { class: 'tip-title', text: `${g.host} / GPU ${g.index}` }),
    h('div', { class: 'tip-sub', text: [g.model, t(`state.${g.state}`), g.hot && t('state.hot')].filter(Boolean).join(', ') }),
    h('dl', {}, rows.flatMap(([label, value]) => [h('dt', { text: label }), h('dd', { text: value })])),
  );
  const box = el.getBoundingClientRect();
  placeTip(box.left + box.width / 2, box.top, box.bottom);
}

function hideTip() {
  tipTarget = null;
  $('tip').hidden = true;
}

// ---------- charts ----------

const trim = (v) => String(Math.round(v * 100) / 100);

/** One trends panel: its charts follow a view built from the state. */
const panels = {
  serving: { name: 'serving', body: 'serving-trends', scope: 'serving-scope', tools: 'serving-tools', builtKey: '', charts: [], els: null },
  gpu: { name: 'gpu', body: 'gpu-trends', scope: 'gpu-scope', tools: 'gpu-tools', builtKey: '', charts: [], els: null },
};
let cursorTime = null;
let cursorOwner = null; // the chart under the pointer or holding the keyboard focus

function chartSpec(key, { single, memTotal, queueLine }) {
  const snap = state.snapshot;
  switch (key) {
    case 'util':
      return { key, name: t(single ? 'chart.util' : 'chart.utilAvg'), min: 0, max: 100, ticks: () => (v) => `${v}%`, format: fmt.pct };
    case 'mem': {
      const unit = memTotal >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3;
      return { key, name: t('chart.mem'), min: 0, max: memTotal || null, unit, ticks: () => (v) => trim(v / unit), format: (v) => fmt.bytesOf(v, memTotal), tableFormat: fmt.bytes };
    }
    case 'temp': {
      const hot = snap.thresholds.hotTemp;
      return { key, name: t(single ? 'chart.temp' : 'chart.tempMax'), min: 20, max: 100, ticks: () => (v) => `${v}°`, format: fmt.temp, reference: { value: hot, label: t('chart.hotLine', { temp: hot }) } };
    }
    case 'power':
      // Ticks use the unit of the figure above the chart.
      return { key, name: t('chart.power'), min: 0, max: null, ticks: (peak) => (v) => trim(peak >= 1000 ? v / 1000 : v), format: fmt.watts };
    case 'outputTps':
      return { key, name: t('chart.outputTps'), min: 0, max: null, floor: 10, ticks: () => (v) => (v >= 1000 ? `${trim(v / 1000)}k` : trim(v)), format: (v) => `${fmt.rate(v)} tok/s`, tableFormat: fmt.rate };
    case 'waiting': {
      const limit = snap.thresholds.queueWarn;
      // The limit applies to one model, so it is drawn where a line is one model.
      const reference = queueLine ? { value: limit, label: t('chart.queueLine', { n: limit }) } : undefined;
      return { key, name: t('chart.waiting'), min: 0, max: null, floor: 10, ticks: () => trim, format: fmt.count, reference };
    }
    case 'running':
      return { key, name: t('chart.running'), min: 0, max: null, floor: 10, ticks: () => trim, format: fmt.count };
    case 'ttft':
      return { key, name: t('chart.ttft'), min: 0, max: null, how: 'max', ticks: (peak, max) => (v) => (max <= 1 ? `${Math.round(v * 1000)}ms` : `${trim(v)}s`), format: fmt.duration };
    default:
      return null;
  }
}

/** History sampled on a fixed grid ends up to one step in the past; the snapshot's reading closes the gap. */
function withNow(points, value, history) {
  const now = state.snapshot.generatedAt / 1000;
  return !state.error && now > history.end && Number.isFinite(value) ? [...points, [now, value]] : points;
}

const historyEnd = (history) => (!state.error && state.snapshot.generatedAt / 1000 > history.end ? state.snapshot.generatedAt / 1000 : history.end);

/**
 * What a trends panel shows: { specs, lines, history, stale, legend, facts }.
 * lines are [{ key, name, color, series: { chart key: points } }].
 */
function gpuView() {
  const focus = state.gpuFocus;
  const source = focus.type === 'all' ? 'fleet' : 'gpu';
  const current = fresh(source);
  const history = current || state.history.gpu.data || state.history.fleet.data;
  const gpus = focusGpus();
  const a = aggregate(gpus);
  const specs = ['util', 'mem', 'temp', 'power'].map((key) => chartSpec(key, { single: focus.type === 'gpu', memTotal: a.memTotal }));
  const now = { util: a.util, mem: a.memUsed, temp: a.temp, power: a.power };
  const series = {};
  if (history) {
    for (const spec of specs) series[spec.key] = current ? withNow(history.series[spec.key] || [], now[spec.key], history) : history.series[spec.key] || [];
  }
  return { specs, lines: [{ key: 'all', name: '', color: 's1', series }], history, stale: !current, legend: null, facts: null, identity: `${source}|${historyKeys()[source]}` };
}

function servingView() {
  const models = servedModels();
  const current = fresh('serving');
  const history = current || state.history.serving.data;
  const selected = focusModel();
  const split = Boolean(selected) || colored();
  const specs = ['outputTps', 'waiting', 'running', 'ttft'].map((key) => chartSpec(key, { queueLine: split }));
  const groups = new Map((history?.groups || []).map((group) => [group.name, group.series]));
  const nowOf = (m) => ({ outputTps: m.outputTps, waiting: m.waiting, running: m.running, ttft: m.ttftP95 });
  const lineOf = (m) => {
    const series = {};
    for (const spec of specs) {
      const points = groups.get(m.name)?.[spec.key] || [];
      series[spec.key] = current ? withNow(points, nowOf(m)[spec.key], history) : points;
    }
    return { key: m.name, name: shortModel(m.name), title: m.name, color: modelColor(m.name), series };
  };
  let lines;
  if (selected) lines = [lineOf(selected)];
  else if (split) lines = models.map(lineOf);
  else {
    // Too many models to tell apart by color: one line for all of them.
    const each = models.map(lineOf);
    const series = {};
    for (const spec of specs) series[spec.key] = combine(each.map((line) => line.series[spec.key]), spec.how);
    lines = [{ key: 'total', name: t('scope.total', { n: models.length }), color: 's1', series }];
  }
  const facts = selected
    ? [
        [t('fact.rps'), fmt.rate(selected.requestsPerSecond)],
        [t('fact.promptTps'), fmt.rate(selected.promptTps)],
        [t('fact.ttftP50'), fmt.duration(selected.ttftP50)],
        [t('fact.queueP95'), fmt.duration(selected.queueP95)],
      ]
    : null;
  return { specs, lines, history, stale: !current, legend: lines.length > 1 ? lines : null, facts, identity: `${state.range}|${selected ? selected.name : split ? 'each' : 'total'}` };
}

const viewOf = (panel) => (panel.name === 'serving' ? servingView() : gpuView());
const allCharts = () => [...panels.serving.charts, ...panels.gpu.charts];

/** Samples closer than a minute apart need seconds to tell them apart. */
const subMinute = (history) => (history?.step ?? 60) < 60;

function showChartTip(entry, hit) {
  const rows = hit.values
    .map((item, i) => ({ ...item, line: entry.lines[i] }))
    .filter((row) => row.value !== null)
    .sort((a, b) => b.value - a.value);
  $('tip').replaceChildren(
    h('div', { class: 'tip-sub num', text: fmt.clock(hit.time, { withSeconds: entry.subMinute }) }),
    h(
      'dl',
      { class: 'tip-series' },
      rows.flatMap((row) => [h('dt', {}, h('span', { class: `key ${row.line.color}` }), row.line.name), h('dd', { class: 'num', text: entry.format(row.value) })]),
    ),
  );
  // Beside the crosshair, on the side with more room, so the point under it stays visible.
  const tip = $('tip');
  tip.hidden = false;
  const size = tip.getBoundingClientRect();
  const box = entry.svg.getBoundingClientRect();
  const at = entry.chart.clientXOf(hit.time);
  const left = at + 14 + size.width <= Math.min(box.right, window.innerWidth - 8) ? at + 14 : at - 14 - size.width;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, Math.min(window.innerHeight - size.height - 8, box.top + 4))}px`;
}

function setCursor(time, owner = cursorOwner) {
  cursorTime = time;
  cursorOwner = time === null ? null : owner;
  for (const c of allCharts()) {
    c.chart.setCursor(time);
    const hit = c.chart.nearest(time ?? c.end);
    const value = hit ? combineValues(hit.values.map((item) => item.value).filter((v) => v !== null), c.how) : null;
    c.valueEl.textContent = value === null ? '–' : c.format(value);
    c.timeEl.textContent = time !== null && hit ? fmt.clock(hit.time, { withSeconds: c.subMinute }) : '';
  }
  // Several lines share one figure above the chart, so each is named beside the crosshair.
  if (time !== null && cursorOwner && cursorOwner.lines.length > 1 && cursorOwner.svg.isConnected) {
    const hit = cursorOwner.chart.nearest(time);
    if (hit) {
      tipTarget = null;
      showChartTip(cursorOwner, hit);
      return;
    }
  }
  if (!tipTarget) $('tip').hidden = true;
}

function buildCharts(panel, host, specs) {
  panel.charts = [];
  panel.identity = '';
  for (const spec of specs) {
    const svg = s('svg', { class: 'chart-plot', tabindex: '0', role: 'img' });
    const timeEl = h('span', { class: 'chart-time num' });
    const valueEl = h('span', { class: 'chart-value num' });
    host.append(h('figure', {}, h('figcaption', { class: 'chart-head' }, h('span', { class: 'chart-name', text: spec.name }), h('span', { class: 'chart-read' }, timeEl, ' ', valueEl)), svg));
    const entry = { key: spec.key, svg, chart: lineChart(svg), valueEl, timeEl, format: spec.format, how: spec.how, lines: [], end: 0, subMinute: false };
    svg.addEventListener('pointermove', (e) => setCursor(entry.chart.timeAt(e.clientX), entry));
    svg.addEventListener('pointerleave', () => setCursor(null));
    svg.addEventListener('blur', () => setCursor(null));
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setCursor(entry.chart.step(e.key === 'ArrowLeft' ? -1 : 1), entry);
      } else if (e.key === 'Escape' && cursorTime !== null) {
        e.stopPropagation();
        setCursor(null);
      }
    });
    panel.charts.push(entry);
  }
}

function updateCharts(panel, view) {
  const { history, specs, lines } = view;
  if (!history) return;
  const end = historyEnd(history);
  // A new range or a new subject is drawn in from the left; a new reading is not.
  const reveal = motionOn() && !view.stale && panel.identity !== view.identity;
  if (!view.stale) panel.identity = view.identity;
  for (const spec of specs) {
    const entry = panel.charts.find((c) => c.key === spec.key);
    const series = lines.map((line) => ({ key: line.key, color: line.color, points: line.series[spec.key] || [] }));
    const values = series.flatMap((item) => item.points.map((p) => p[1]).filter(Number.isFinite));
    const peak = values.length ? Math.max(...values) : 0;
    let max = spec.max ?? niceMax(Math.max(peak, spec.floor ?? 0, spec.reference?.value ? spec.reference.value * 1.2 : 0));
    if (spec.unit && max < spec.unit) max = spec.unit; // nothing to scale against yet
    Object.assign(entry, { format: spec.format, how: spec.how, lines, end, subMinute: subMinute(history) });
    entry.chart.update({
      series,
      start: history.start,
      end,
      step: history.step,
      min: spec.min,
      max,
      // Memory ticks are clean numbers in the displayed unit, not fractions of the total.
      ticks: spec.unit ? niceTicks(spec.min / spec.unit, max / spec.unit).map((v) => v * spec.unit) : niceTicks(spec.min, max),
      tickFormat: spec.ticks(peak, max),
      timeFormat: (time) => fmt.clock(time),
      reference: spec.reference,
      emptyLabel: t('chart.noData'),
      reveal,
    });
    const last = entry.chart.nearest(end);
    const named = last ? last.values.map((item, i) => (item.value === null ? null : `${lines[i].name} ${spec.format(item.value)}`.trim())).filter(Boolean) : [];
    entry.svg.setAttribute('aria-label', named.length ? t('chart.aria', { name: spec.name, values: named.join(', '), max: spec.format(peak) }) : `${spec.name}: ${t('chart.noData')}`);
  }
}

function renderHistoryTable(host, view) {
  const { history, specs, lines } = view;
  const many = lines.length > 1;
  const lookup = lines.map((line) => Object.fromEntries(specs.map((spec) => [spec.key, new Map(line.series[spec.key] || [])])));
  const times = [...new Set(lookup.flatMap((byKey) => specs.flatMap((spec) => [...byKey[spec.key].keys()])))].sort((a, b) => b - a);
  if (!history || !times.length) {
    host.replaceChildren(h('p', { class: 'muted', text: t('chart.noData') }));
    return;
  }
  const withSeconds = subMinute(history);
  host.replaceChildren(
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: t('chart.time') }), many && h('th', { scope: 'col', text: t('col.servedModel') }), specs.map((spec) => h('th', { scope: 'col', class: 'r', text: spec.name })))),
      h(
        'tbody',
        {},
        times.flatMap((time) =>
          lines.map((line, i) =>
            h(
              'tr',
              {},
              h('td', { class: 'num', text: fmt.clock(time, { withSeconds }) }),
              many && h('td', {}, h('span', { class: 'with-key' }, h('span', { class: `key ${line.color}` }), mono(line.name))),
              specs.map((spec) => h('td', { class: 'r num', text: (spec.tableFormat || spec.format)(lookup[i][spec.key].get(time)) })),
            ),
          ),
        ),
      ),
    ),
  );
}

// ---------- trends panels ----------

/** What the charts of a panel are following, with a way back to everything. */
function renderScope(panel) {
  const host = $(panel.scope);
  let title = null;
  let sub;
  let back;
  if (panel.name === 'serving') {
    const m = focusModel();
    if (m) {
      title = m.name;
      sub = t('focus.model.sub', { n: m.replicas });
      back = () => setModel(null);
    } else sub = hasServing() ? t('scope.allModels', { n: servedModels().length }) : '';
  } else {
    const focus = state.gpuFocus;
    const gpus = focusGpus();
    back = () => setGpuFocus({ type: 'all' });
    if (focus.type === 'gpu') {
      const g = gpus[0];
      title = `${g.host} / GPU ${g.index}`;
      sub = [g.model, t(`state.${g.state}`), g.hot && t('state.hot'), g.processCount !== null && t('focus.gpu.processes', { n: g.processCount })].filter(Boolean).join(' · ');
    } else if (focus.type === 'server') {
      title = focus.host;
      sub = t('focus.server.sub', { gpus: gpus.length, active: gpus.filter((g) => g.state === 'active').length });
    } else sub = t('scope.allServers', { n: state.snapshot.servers.length });
  }
  keepFocus(host, () =>
    host.replaceChildren(
      ...[
        title && h('span', { class: 'scope-title mono', text: title, title }),
        h('span', { class: 'scope-sub', text: sub, title: sub }),
        title && h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('focus.back'), title: t('focus.back'), dataset: { fkey: 'back' }, onclick: back }, icon('close')),
      ].filter(Boolean),
    ),
  );
}

function renderTrendTools(panel) {
  const tools = $(panel.tools);
  const asTable = state.asTable[panel.name];
  const signature = `${asTable}|${getLang()}`;
  if (tools.dataset.signature === signature) return;
  tools.dataset.signature = signature;
  keepFocus(tools, () =>
    tools.replaceChildren(
      h('button', {
        type: 'button',
        class: 'link-btn',
        text: t(asTable ? 'chart.asChart' : 'chart.asTable'),
        dataset: { fkey: 'as-table' },
        onclick: () => {
          state.asTable[panel.name] = !asTable;
          renderTrends();
        },
      }),
    ),
  );
}

function renderTrendPanel(panel) {
  const body = $(panel.body);
  if (panel.name === 'serving' && !hasServing()) {
    panel.builtKey = '';
    panel.charts = [];
    body.replaceChildren();
    return;
  }
  renderScope(panel);
  renderTrendTools(panel);
  const view = viewOf(panel);
  const asTable = state.asTable[panel.name];
  // Chart titles are part of the key: "average" becomes "GPU utilization" for one GPU.
  const key = [getLang(), asTable, view.specs.map((spec) => `${spec.key}:${spec.name}`).join(','), Boolean(view.facts)].join('|');
  if (key !== panel.builtKey) {
    panel.builtKey = key;
    const factsEl = h('dl', { class: 'facts' });
    const legendEl = h('ul', { class: 'legend' });
    const chartsHost = h('div', { class: `charts${asTable ? ' as-table' : ''}` });
    body.replaceChildren(factsEl, legendEl, chartsHost);
    if (asTable) panel.charts = [];
    else buildCharts(panel, chartsHost, view.specs);
    panel.els = { factsEl, legendEl, chartsHost };
  }
  const { factsEl, legendEl, chartsHost } = panel.els;
  factsEl.hidden = !view.facts;
  if (view.facts) factsEl.replaceChildren(...view.facts.map(([label, value]) => h('div', {}, h('dt', { text: label }), h('dd', { class: 'num', text: value }))));
  legendEl.hidden = !view.legend;
  if (view.legend) {
    keepFocus(legendEl, () =>
      legendEl.replaceChildren(
        ...view.legend.map((line) => h('li', {}, h('button', { type: 'button', title: line.title, dataset: { fkey: `legend:${line.key}` }, onclick: () => setModel(line.key) }, h('span', { class: `key ${line.color}` }), line.name))),
      ),
    );
  }
  chartsHost.classList.toggle('stale', view.stale);
  if (asTable) renderHistoryTable(chartsHost, view);
  else updateCharts(panel, view);
}

function renderTrends() {
  if (!state.snapshot) return;
  renderKpis();
  renderTrendPanel(panels.serving);
  renderTrendPanel(panels.gpu);
  setCursor(cursorTime);
}

// ---------- wiring ----------

let introduced = false;

function render() {
  renderHeader();
  renderBanner();
  if (!state.snapshot) return;
  validateFocus();
  const deck = document.querySelector('.deck');
  deck.dataset.serving = hasServing() ? 'on' : 'off';
  if (!introduced) {
    // Panels and GPU cells arrive in turn, the first time only.
    introduced = true;
    deck.classList.add('intro');
    setTimeout(() => deck.classList.remove('intro'), 1500);
  }
  renderAttention();
  renderModels();
  renderFlow();
  renderServers();
  renderTrends();
  if (tipTarget?.isConnected) showGpuTip(tipTarget);
  else if (cursorTime === null) hideTip();
}

function bind() {
  $('lang-select').addEventListener('change', (e) => {
    setLang(e.target.value);
    applyStatic();
    tickClock();
    render();
  });
  $('motion-select').addEventListener('change', (e) => setMotion(e.target.value));
  onMotionChange(render);
  $('tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('button')?.dataset.tab;
    if (!tab) return;
    state.tab = tab;
    renderServers();
  });
  $('servers').addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (cell) {
      toggleGpuFocus({ type: 'gpu', id: cell.dataset.gpu });
      return;
    }
    const id = e.target.closest('tr[data-click]')?.dataset.click;
    if (id) {
      toggleGpuFocus({ type: 'gpu', id });
      return;
    }
    const host = e.target.closest('tr[data-host]')?.dataset.host;
    if (host) toggleGpuFocus({ type: 'server', host });
  });
  $('models').addEventListener('click', (e) => {
    const name = e.target.closest('tr[data-click]')?.dataset.click;
    if (name) setModel(state.model === name ? null : name);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || (state.model === null && state.gpuFocus.type === 'all')) return;
    state.model = null;
    setGpuFocus({ type: 'all' });
  });
  window.addEventListener('scroll', hideTip, { passive: true, capture: true });
}

initLang();
initMotion();
applyStatic();
bind();
tickClock();
setInterval(tickClock, 1000);
render();
refresh();
