// minus-gpudeck UI. Polls the server, keeps a small state object, and renders from
// it. Instruments are built once and then moved to new readings, so arcs and
// numbers travel instead of jumping. All text that comes from the servers
// (hostnames, commands, user names) goes in through textContent, never as markup.
import { applyStatic, getLang, initLang, setLang, t } from './i18n.js';
import * as fmt from './format.js';
import { lineChart, niceMax, niceTicks } from './chart.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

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

/** Move a number to a new value over a moment instead of swapping it. */
function setNumber(el, value, format = (v) => String(Math.round(v))) {
  cancelAnimationFrame(el.tweenFrame);
  if (!Number.isFinite(value)) {
    el.textContent = '–';
    el.tweenValue = undefined;
    return;
  }
  const from = el.tweenValue ?? 0; // a first reading counts up from zero
  el.tweenValue = value;
  if (reducedMotion.matches || from === value) {
    el.textContent = format(value);
    return;
  }
  const started = performance.now();
  const frame = (now) => {
    const k = Math.min(1, (now - started) / 800);
    const eased = 1 - (1 - k) ** 3;
    el.textContent = format(from + (value - from) * eased);
    if (k < 1) el.tweenFrame = requestAnimationFrame(frame);
  };
  el.tweenFrame = requestAnimationFrame(frame);
}

const state = {
  snapshot: null,
  receivedAt: null,
  error: null,
  range: stored('range', '1h', ['15m', '1h', '6h', '24h']),
  // What the core panel shows: everything, one server, or one GPU.
  focus: { type: 'all' },
  tab: 'processes',
  chartsAsTable: false,
  sort: {
    gpus: { key: 'host', dir: 'asc' },
    processes: { key: 'mem', dir: 'desc' },
  },
  history: { key: '', data: null },
};

// ---------- data ----------

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
  return body;
}

const focusTarget = () => (state.focus.type === 'gpu' ? state.focus.id : state.focus.type === 'server' ? state.focus.host : '');
const historyKey = () => `${state.range}|${state.focus.type}|${focusTarget()}`;

async function loadHistory() {
  const want = historyKey();
  const params = new URLSearchParams({ range: state.range });
  if (state.focus.type === 'gpu') params.set('gpu', state.focus.id);
  if (state.focus.type === 'server') params.set('host', state.focus.host);
  try {
    const data = await getJson(`/api/history?${params}`);
    if (want === historyKey()) state.history = { key: want, data };
  } catch {
    // The last traces stay on screen; the snapshot request reports the outage.
  }
}

let timer = null;

async function refresh() {
  clearTimeout(timer);
  if (document.hidden) return; // resumes on visibilitychange
  const history = loadHistory();
  try {
    state.snapshot = await getJson('/api/snapshot');
    state.receivedAt = Date.now();
    state.error = null;
  } catch (err) {
    state.error = err.message;
  }
  await history;
  render();
  if (!state.error) heartbeat();
  timer = setTimeout(refresh, (state.snapshot?.refreshSeconds ?? 5) * 1000);
}

/** Re-render now, then again once the history for the new focus has arrived. */
function focusChanged() {
  render();
  loadHistory().then(render);
}

function setFocus(focus) {
  state.focus = focus;
  $('core').scrollTop = 0;
  focusChanged();
}

// ---------- derived data ----------

const allGpus = () => state.snapshot.servers.flatMap((server) => server.gpus);
const sum = (list, pick) => list.reduce((acc, item) => acc + (pick(item) ?? 0), 0);

function focusGpus() {
  const { focus } = state;
  if (focus.type === 'gpu') return allGpus().filter((g) => g.id === focus.id);
  if (focus.type === 'server') return allGpus().filter((g) => g.host === focus.host);
  return allGpus();
}

function aggregate(gpus) {
  const temps = gpus.map((g) => g.temp).filter((v) => v !== null);
  return {
    count: gpus.length,
    active: gpus.filter((g) => g.state === 'active').length,
    hot: gpus.filter((g) => g.hot).length,
    util: gpus.length ? sum(gpus, (g) => g.util) / gpus.length : null,
    memUsed: sum(gpus, (g) => g.memUsed),
    memTotal: sum(gpus, (g) => g.memTotal),
    temp: temps.length ? Math.max(...temps) : null,
    power: sum(gpus, (g) => g.power),
  };
}

const modelsOf = (gpus) => [...new Set(gpus.map((g) => g.model).filter(Boolean))].join(', ');

// ---------- header ----------

function renderHeader() {
  const snap = state.snapshot;
  $('site-name').textContent = snap?.site || '';
  document.title = snap?.site ? `${snap.site} – minus-gpudeck` : 'minus-gpudeck';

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
}

/** One pulse on the link light for every reading that arrives. */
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
const arc = (fraction, sweep) => `${(Math.min(1, Math.max(0, fraction)) * sweep).toFixed(2)} 100`;

// ---------- core panel ----------

let coreKey = '';
let core = null; // elements of the panel that change with each reading
let charts = []; // { key, svg, chart, valueEl, timeEl, format, last }
let cursorTime = null;

function buildReactor() {
  const C = 160;
  const ring = (cls, r, attrs = {}) => s('circle', { class: cls, cx: C, cy: C, r, ...attrs });
  const top = { transform: `rotate(-90 ${C} ${C})` };
  const util = ring('ring-util', 120, { 'stroke-width': 14, pathLength: 100, 'stroke-dasharray': '0 100', ...top });
  const mem = ring('ring-mem', 98, { 'stroke-width': 3, pathLength: 100, 'stroke-dasharray': '0 100', ...top });
  const svg = s('svg', { viewBox: '0 0 320 320', role: 'img' });
  svg.append(
    ring('ring-ticks', 152, { pathLength: 120, 'stroke-dasharray': '0.12 0.88' }),
    ring('ring-code', 143, { 'stroke-dasharray': '70 26 10 26 34 60' }),
    ring('ring-track', 120, { 'stroke-width': 14 }),
    util,
    // Cuts the arc into sixty segments.
    ring('ring-gaps', 120, { 'stroke-width': 16, pathLength: 60, 'stroke-dasharray': '0.14 0.86', ...top }),
    ring('ring-mem-track', 98, { 'stroke-width': 3 }),
    mem,
    ring('ring-inner', 84, { 'stroke-dasharray': '2 7' }),
    // The scale the outer arc is read against.
    s('text', { x: C, y: C - 134 }, '0'),
    s('text', { x: C + 134, y: C }, '25'),
    s('text', { x: C, y: C + 134 }, '50'),
    s('text', { x: C - 134, y: C }, '75'),
  );
  const value = h('span');
  const label = h('div', { class: 'reactor-label' });
  const el = h(
    'div',
    { class: 'reactor' },
    h('div', { class: 'reactor-sweep' }),
    svg,
    h('div', { class: 'reactor-readout' }, h('div', { class: 'reactor-value' }, value, h('small', { text: '%' })), label),
  );
  return { el, svg, util, mem, value, label };
}

function chartSpecs() {
  const single = state.focus.type === 'gpu';
  const memTotal = sum(focusGpus(), (g) => g.memTotal);
  const unit = memTotal >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3;
  const trim = (v) => String(Math.round(v * 100) / 100);
  const hot = state.snapshot.thresholds.hotTemp;
  return [
    { key: 'util', name: t(single ? 'chart.util' : 'chart.utilAvg'), min: 0, max: 100, tickFormat: (v) => `${v}%`, format: fmt.pct },
    { key: 'mem', name: t('chart.mem'), min: 0, max: memTotal || null, unit, tickFormat: (v) => trim(v / unit), format: (v) => fmt.bytesOf(v, memTotal) },
    { key: 'temp', name: t(single ? 'chart.temp' : 'chart.tempMax'), min: 20, max: 100, tickFormat: (v) => `${v}°`, format: fmt.temp, reference: { value: hot, label: t('chart.hotLine', { temp: hot }) } },
    { key: 'power', name: t('chart.power'), min: 0, max: null, tickFormat: null, format: fmt.watts },
  ];
}

const currentHistory = () => (state.history.key === historyKey() ? state.history.data : null);

/**
 * History sampled on a fixed grid ends up to one step in the past. Appending
 * the snapshot's reading makes every trace end at the figure shown beside it.
 */
function withNow(history) {
  const now = state.snapshot.generatedAt / 1000;
  if (state.error || now <= history.end) return history;
  const a = aggregate(focusGpus());
  const current = { util: a.util, mem: a.memUsed, temp: a.temp, power: a.power };
  const series = {};
  for (const [name, points] of Object.entries(history.series)) {
    series[name] = Number.isFinite(current[name]) ? [...points, [now, current[name]]] : points;
  }
  return { ...history, end: now, series };
}

/** The history to draw: the current one, or the last one (dimmed) while a new one loads. */
function shownHistory() {
  const current = currentHistory();
  return current ? withNow(current) : state.history.data;
}

/** Samples closer than a minute apart need seconds to tell them apart. */
const subMinute = () => (shownHistory()?.step ?? 60) < 60;

function setCursor(time) {
  cursorTime = time;
  for (const c of charts) {
    c.chart.setCursor(time);
    const point = time === null ? c.last : c.chart.nearest(time);
    c.valueEl.textContent = point ? c.format(point[1]) : '–';
    c.timeEl.textContent = time !== null && point ? fmt.clock(point[0], { withSeconds: subMinute() }) : '';
  }
}

function buildCharts(host) {
  charts = [];
  for (const spec of chartSpecs()) {
    const svg = s('svg', { class: 'chart-plot', tabindex: '0', role: 'img' });
    const timeEl = h('span', { class: 'chart-name num' });
    const valueEl = h('span', { class: 'chart-value num' });
    host.append(h('figure', {}, h('figcaption', { class: 'chart-head' }, h('span', { class: 'chart-name', text: spec.name }), h('span', {}, timeEl, ' ', valueEl)), svg));
    const entry = { key: spec.key, svg, chart: lineChart(svg), valueEl, timeEl, format: spec.format, last: null };
    svg.addEventListener('pointermove', (e) => setCursor(entry.chart.timeAt(e.clientX)));
    svg.addEventListener('pointerleave', () => setCursor(null));
    svg.addEventListener('blur', () => setCursor(null));
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setCursor(entry.chart.step(e.key === 'ArrowLeft' ? -1 : 1));
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        setCursor(null);
      }
    });
    charts.push(entry);
  }
}

function updateCharts(host) {
  const history = shownHistory();
  host.classList.toggle('stale', !currentHistory());
  if (!history) return;
  for (const spec of chartSpecs()) {
    const entry = charts.find((c) => c.key === spec.key);
    const points = history.series[spec.key] || [];
    const valid = points.filter((p) => Number.isFinite(p[1]));
    const peak = valid.length ? Math.max(...valid.map((p) => p[1])) : 0;
    let max = spec.max ?? niceMax(peak);
    if (spec.unit && max < spec.unit) max = spec.unit; // nothing to scale against yet
    const kilo = spec.key === 'power' && peak >= 1000; // same unit as the figure above the trace
    const tickFormat = spec.tickFormat || ((v) => String(Math.round((kilo ? v / 1000 : v) * 100) / 100));
    entry.last = valid.length ? valid[valid.length - 1] : null;
    entry.format = spec.format;
    entry.chart.update({
      points,
      start: history.start,
      end: history.end,
      min: spec.min,
      max,
      // Memory ticks are clean numbers in the displayed unit, not fractions of the total.
      ticks: spec.unit ? niceTicks(spec.min / spec.unit, max / spec.unit).map((v) => v * spec.unit) : niceTicks(spec.min, max),
      tickFormat,
      timeFormat: (time) => fmt.clock(time),
      reference: spec.reference,
      emptyLabel: t('chart.noData'),
    });
    entry.svg.setAttribute(
      'aria-label',
      valid.length
        ? t('chart.aria', { name: spec.name, value: spec.format(entry.last[1]), min: spec.format(Math.min(...valid.map((p) => p[1]))), max: spec.format(peak) })
        : `${spec.name}: ${t('chart.noData')}`,
    );
  }
  setCursor(cursorTime);
}

function renderHistoryTable(host) {
  const history = shownHistory();
  host.classList.toggle('stale', !currentHistory());
  const specs = chartSpecs();
  const times = history?.series.util?.map((p) => p[0]) || [];
  if (!times.length) {
    host.replaceChildren(h('p', { class: 'chart-empty', text: t('chart.noData') }));
    return;
  }
  const lookup = Object.fromEntries(specs.map((spec) => [spec.key, new Map(history.series[spec.key] || [])]));
  const table = h(
    'table',
    {},
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: t('chart.time') }), specs.map((spec) => h('th', { scope: 'col', class: 'r', text: spec.name })))),
    h(
      'tbody',
      {},
      [...times].reverse().map((time) =>
        h(
          'tr',
          {},
          h('td', { class: 'num', text: fmt.clock(time, { withSeconds: subMinute() }) }),
          specs.map((spec) => h('td', { class: 'r num', text: spec.key === 'mem' ? fmt.bytes(lookup.mem.get(time)) : spec.format(lookup[spec.key].get(time)) })),
        ),
      ),
    ),
  );
  host.replaceChildren(h('div', { class: 'table-wrap', style: 'max-height: 380px; overflow-y: auto' }, table));
}

function advisories() {
  const { idleWindowMinutes } = state.snapshot.thresholds;
  const rows = [];
  for (const g of allGpus()) {
    if (g.hot) rows.push({ g, icon: 'critical', text: t('advisory.hot', { temp: fmt.temp(g.temp) }) });
  }
  for (const g of allGpus()) {
    if (g.state === 'idle') rows.push({ g, icon: 'warning', text: t('advisory.idle', { mem: fmt.bytes(g.memUsed), min: idleWindowMinutes }) });
  }
  if (!rows.length) return h('p', { class: 'chart-empty', text: t('advisory.none') });
  return h(
    'div',
    { class: 'advisories' },
    rows.map((row) =>
      h(
        'button',
        { type: 'button', class: 'advisory', onclick: () => setFocus({ type: 'gpu', id: row.g.id }) },
        icon(row.icon),
        mono(`${row.g.host} / GPU ${row.g.index}`),
        h('span', { text: row.text }),
      ),
    ),
  );
}

function processBlock(processes, withGpu) {
  if (state.snapshot.processes === null) return h('p', { class: 'chart-empty', text: t('empty.noProcesses.title') });
  if (!processes.length) return h('p', { class: 'chart-empty', text: t('proc.none') });
  return h(
    'table',
    {},
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        withGpu && h('th', { scope: 'col', text: t('col.gpu') }),
        h('th', { scope: 'col', text: t('col.pid') }),
        h('th', { scope: 'col', text: t('col.user') }),
        h('th', { scope: 'col', text: t('col.command') }),
        h('th', { scope: 'col', class: 'r', text: t('col.mem') }),
      ),
    ),
    h(
      'tbody',
      {},
      processes.map((p) =>
        h(
          'tr',
          {},
          withGpu && h('td', {}, h('span', { class: 'chip', text: String(p.gpuIndex ?? '–') })),
          h('td', { class: 'mono num', text: String(p.pid) }),
          h('td', { class: 'mono', text: p.user || '–' }),
          h('td', { class: 'wrap mono', style: 'min-width: 0', text: p.command || '–' }),
          h('td', { class: 'r num', text: fmt.bytes(p.memUsed) }),
        ),
      ),
    ),
  );
}

function renderCore() {
  const snap = state.snapshot;
  const panel = $('core');

  // A focused GPU or server can leave between readings.
  if (!focusGpus().length && state.focus.type !== 'all') state.focus = { type: 'all' };
  const { focus } = state;
  const gpus = focusGpus();
  const a = aggregate(gpus);

  const key = `${focus.type}|${focusTarget()}|${getLang()}|${state.chartsAsTable}`;
  if (key !== coreKey) {
    coreKey = key;
    cursorTime = null;
    const reactor = buildReactor();
    const title = h('h1', { class: `core-title${focus.type === 'server' ? ' mono' : ''}` });
    const sub = h('p', { class: 'core-sub' });
    const readouts = [0, 1, 2, 3].map(() => ({ dt: h('dt'), dd: h('dd') }));
    const chartsHost = h('div', { class: 'charts' });
    const extra = h('div', { class: 'core-block' });
    panel.replaceChildren(
      h(
        'div',
        { class: 'core-head' },
        h('div', {}, title, sub),
        focus.type !== 'all' && h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('focus.back'), title: t('focus.back'), onclick: () => setFocus({ type: 'all' }) }, icon('close')),
      ),
      reactor.el,
      h('dl', { class: 'readouts' }, readouts.map((r) => h('div', { class: 'readout' }, r.dt, r.dd))),
      h(
        'div',
        { class: 'core-range' },
        h(
          'div',
          { class: 'segmented', role: 'group', 'aria-label': t('range.label') },
          ['15m', '1h', '6h', '24h'].map((range) =>
            h('button', {
              type: 'button',
              text: t(`range.${range}`),
              'aria-pressed': String(range === state.range),
              onclick: () => {
                if (range === state.range) return;
                state.range = range;
                store('range', range);
                coreKey = ''; // redraw the range buttons
                focusChanged();
              },
            }),
          ),
        ),
        h('button', {
          type: 'button',
          class: 'link-btn',
          text: t(state.chartsAsTable ? 'chart.asChart' : 'chart.asTable'),
          onclick: () => {
            state.chartsAsTable = !state.chartsAsTable;
            render();
          },
        }),
      ),
      chartsHost,
      extra,
    );
    if (state.chartsAsTable) charts = [];
    else buildCharts(chartsHost);
    core = { reactor, title, sub, readouts, chartsHost, extra };
  }

  // Title
  let name;
  if (focus.type === 'gpu') {
    const g = gpus[0];
    name = `${g.host} GPU ${g.index}`;
    core.title.textContent = t('focus.gpu', { index: g.index });
    core.sub.textContent = [g.host, g.model].filter(Boolean).join(', ');
  } else if (focus.type === 'server') {
    name = focus.host;
    core.title.textContent = focus.host;
    core.sub.textContent = t('focus.server.sub', { gpus: gpus.length, model: modelsOf(gpus) });
  } else {
    name = t('focus.all');
    core.title.textContent = name;
    core.sub.textContent = t('focus.all.sub', { servers: snap.summary.servers, gpus: snap.summary.gpus });
  }

  // Reactor
  const memFraction = a.memTotal ? a.memUsed / a.memTotal : 0;
  core.reactor.util.setAttribute('stroke-dasharray', arc((a.util ?? 0) / 100, 100));
  core.reactor.mem.setAttribute('stroke-dasharray', arc(memFraction, 100));
  setNumber(core.reactor.value, a.util);
  core.reactor.label.textContent = t(focus.type === 'gpu' ? 'reactor.util' : 'reactor.utilAvg');
  core.reactor.svg.setAttribute('aria-label', t('reactor.aria', { name, util: fmt.pct(a.util), mem: fmt.bytesOf(a.memUsed, a.memTotal) }));

  // Readouts
  const mem = fmt.bytesParts(a.memUsed, a.memTotal);
  const power = fmt.wattsParts(a.power);
  const tempValue = [a.hot > 0 && icon('critical'), a.temp === null ? '–' : String(Math.round(a.temp)), h('small', { text: '°C' })];
  const fill = (i, label, value, textual) => {
    core.readouts[i].dt.textContent = label;
    core.readouts[i].dd.className = textual ? 'text' : '';
    core.readouts[i].dd.replaceChildren(...[value].flat().filter((v) => v !== false && v !== null));
  };
  if (focus.type === 'gpu') fill(0, t('readout.state'), stateCell(gpus[0].state, false), true);
  else fill(0, t('readout.active'), [String(a.active), h('small', { text: `/ ${a.count}` })]);
  fill(1, t('readout.vram'), [mem.used, h('small', { text: mem.total ? `/ ${mem.total} ${mem.unit}` : mem.unit })]);
  fill(2, t(focus.type === 'gpu' ? 'readout.temp' : 'readout.tempMax'), tempValue);
  fill(3, t('readout.power'), [power.value, h('small', { text: power.unit })]);

  // Traces
  if (state.chartsAsTable) renderHistoryTable(core.chartsHost);
  else updateCharts(core.chartsHost);

  // What belongs under the traces depends on the focus.
  const processes = snap.processes || [];
  if (focus.type === 'gpu') {
    core.extra.replaceChildren(h('h3', { text: t('proc.onGpu') }), processBlock(processes.filter((p) => p.gpuId === focus.id), false));
  } else if (focus.type === 'server') {
    core.extra.replaceChildren(h('h3', { text: t('proc.onServer') }), processBlock(processes.filter((p) => p.host === focus.host), true));
  } else {
    core.extra.replaceChildren(h('h3', { text: t('advisory.title') }), advisories());
  }
}

// ---------- server bays ----------

const cells = new Map(); // GPU id -> { el, parts }

function buildLegend() {
  const legend = $('legend');
  if (legend.dataset.lang === getLang()) return;
  legend.dataset.lang = getLang();
  legend.replaceChildren(
    h('li', {}, h('span', { class: 'key key-util' }), t('legend.util')),
    h('li', {}, h('span', { class: 'key key-mem' }), t('legend.mem')),
    h('li', {}, h('span', { class: 'key key-temp' }), t('legend.temp')),
    h('li', {}, h('span', { class: 'key key-orbit' }), t('legend.orbit')),
  );
}

function gpuAriaLabel(g) {
  const parts = [`${g.host} GPU ${g.index}`, t(`state.${g.state}`), `${t('col.util')} ${fmt.pct(g.util)}`, `${t('col.mem')} ${fmt.bytesOf(g.memUsed, g.memTotal)}`, `${t('col.temp')} ${fmt.temp(g.temp)}`];
  if (g.hot) parts.push(t('state.hot'));
  return parts.join(', ');
}

function buildCell(g) {
  const C = 50;
  const ring = (cls, r, attrs = {}) => s('circle', { class: cls, cx: C, cy: C, r, ...attrs });
  // Arcs span 270 degrees, opening at the bottom.
  const sweep = { pathLength: 100, transform: `rotate(135 ${C} ${C})` };
  const util = ring('dial-util', 37, { ...sweep, 'stroke-dasharray': '0 100' });
  const mem = ring('dial-mem', 28, { ...sweep, 'stroke-dasharray': '0 100' });
  const orbit = s('g', { class: 'dial-orbit' });
  orbit.append(s('circle', { cx: C, cy: 3, r: 2 }));
  const svg = s('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  svg.append(
    ring('dial-ticks', 47, { pathLength: 40, 'stroke-dasharray': '0.07 0.93' }),
    orbit,
    ring('dial-track', 37, { ...sweep, 'stroke-dasharray': '75 100' }),
    util,
    ring('dial-mem-track', 28, { ...sweep, 'stroke-dasharray': '75 100' }),
    mem,
  );
  const value = h('span');
  const flag = h('span', { class: 'cell-flag' });
  const segs = h('span', { class: 'segs' }, Array.from({ length: 10 }, () => h('i')));
  const temp = h('span', { class: 'num' });
  const memText = h('span', { class: 'cell-mem num' });
  const el = h(
    'button',
    { type: 'button', class: 'cell', dataset: { gpu: g.id } },
    h('span', { class: 'cell-top' }, h('span', { text: `GPU ${g.index}` }), flag),
    h('span', { class: 'dial' }, svg, h('span', { class: 'dial-value' }, value, h('small', { text: '%' }))),
    h('span', { class: 'cell-temp' }, segs, temp),
    memText,
  );
  el.addEventListener('click', () => setFocus(state.focus.type === 'gpu' && state.focus.id === g.id ? { type: 'all' } : { type: 'gpu', id: g.id }));
  for (const type of ['pointerenter', 'focus']) el.addEventListener(type, () => showTip(el));
  for (const type of ['pointerleave', 'blur']) el.addEventListener(type, hideTip);

  // The marker's speed is the reading: one lap in 3.2 s at full load.
  const spin = reducedMotion.matches
    ? null
    : orbit.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 3200, iterations: Infinity });
  spin?.pause();
  return { el, util, mem, value, flag, segs, temp, memText, spin };
}

function updateCell(cell, g) {
  const { hotTemp } = state.snapshot.thresholds;
  cell.el.dataset.state = g.state;
  cell.el.classList.toggle('hot', g.hot);
  cell.el.setAttribute('aria-pressed', String(state.focus.type === 'gpu' && state.focus.id === g.id));
  cell.el.setAttribute('aria-label', gpuAriaLabel(g));

  if (g.hot) cell.flag.replaceChildren(icon('critical'), t('state.hot'));
  else if (g.state === 'idle') cell.flag.replaceChildren(icon('warning'), t('state.idle'));
  else if (g.state === 'free') cell.flag.replaceChildren(t('state.free'));
  else cell.flag.replaceChildren();

  const load = Math.min(1, Math.max(0, (g.util ?? 0) / 100));
  cell.util.setAttribute('stroke-dasharray', arc(load, 75));
  cell.mem.setAttribute('stroke-dasharray', arc(g.memTotal ? (g.memUsed ?? 0) / g.memTotal : 0, 75));
  setNumber(cell.value, g.util ?? 0);
  if (cell.spin) {
    if (load < 0.03) cell.spin.pause();
    else {
      cell.spin.updatePlaybackRate(load);
      cell.spin.play();
    }
  }

  // Ten segments from 30 to 100°C. Lit segments in the warning and limit
  // bands take the status colors; the label beside them carries the number.
  const lit = g.temp === null ? 0 : Math.min(10, Math.max(0, Math.round((g.temp - 30) / 7)));
  [...cell.segs.children].forEach((seg, i) => {
    const upper = 30 + 7 * (i + 1);
    seg.className = [i < lit ? 'on' : '', upper > hotTemp ? 'crit' : upper > hotTemp - 10 ? 'warn' : ''].join(' ').trim();
  });
  cell.temp.textContent = fmt.temp(g.temp);
  cell.memText.textContent = fmt.bytesOf(g.memUsed, g.memTotal);
}

function renderBays() {
  const snap = state.snapshot;
  const host = $('bays');
  buildLegend();

  if (!snap.summary.gpus) {
    cells.clear();
    host.dataset.signature = '';
    host.replaceChildren(
      h('div', { class: 'empty', style: 'grid-column: 1 / -1' }, h('strong', { text: t('empty.noGpus.title') }), h('span', { text: t('empty.noGpus.body', { metric: 'DCGM_FI_DEV_GPU_UTIL' }) })),
    );
    return;
  }

  // Rebuild only when the set of GPUs changes; otherwise move the existing
  // instruments, so focus, hover and every animation carry on.
  const signature = `${getLang()}|${snap.servers.map((server) => `${server.host}:${server.gpus.map((g) => g.id).join(',')}`).join('|')}`;
  if (host.dataset.signature !== signature) {
    host.dataset.signature = signature;
    cells.clear();
    host.replaceChildren(
      ...snap.servers.map((server, i) => {
        const row = h('div', { class: 'cells' });
        for (const g of server.gpus) {
          const cell = buildCell(g);
          cells.set(g.id, cell);
          row.append(cell.el);
        }
        const stat = (label) => h('div', {}, h('dt', { text: label }), h('dd', { class: 'num' }));
        const bay = h(
          'section',
          { class: `bay hud${server.gpus.length <= 4 ? ' half' : ''}`, dataset: { host: server.host }, style: `--i: ${i + 1}` },
          h(
            'header',
            { class: 'bay-head' },
            h('button', { type: 'button', class: 'bay-name', text: server.host, title: t('bay.focus', { host: server.host }), onclick: () => setFocus({ type: 'server', host: server.host }) }),
            h('span', { class: 'bay-model' }),
            h('dl', { class: 'bay-stats' }, stat(t('bay.util')), stat(t('bay.power')), stat(t('bay.tempMax')), stat(t('bay.active'))),
          ),
          row,
        );
        return bay;
      }),
    );
  }

  for (const server of snap.servers) {
    const bay = host.querySelector(`[data-host="${CSS.escape(server.host)}"]`);
    const a = aggregate(server.gpus);
    bay.classList.toggle('focused', state.focus.type === 'server' && state.focus.host === server.host);
    const model = modelsOf(server.gpus);
    bay.querySelector('.bay-model').textContent = model ? `${model} × ${server.gpus.length}` : '';
    const [load, power, temp, active] = bay.querySelectorAll('.bay-stats dd');
    load.textContent = fmt.pct(a.util);
    power.textContent = fmt.watts(a.power);
    temp.textContent = fmt.temp(a.temp);
    active.textContent = `${a.active} / ${a.count}`;
    for (const g of server.gpus) updateCell(cells.get(g.id), g);
  }
}

// ---------- tooltip ----------

let tipTarget = null;

function showTip(el) {
  const g = allGpus().find((gpu) => gpu.id === el.dataset.gpu);
  if (!g) return;
  tipTarget = el;
  const tip = $('tip');
  const rows = [
    [t('col.util'), fmt.pct(g.util)],
    [t('col.mem'), fmt.bytesOf(g.memUsed, g.memTotal)],
    [t('col.temp'), fmt.temp(g.temp)],
    [t('col.power'), fmt.watts(g.power)],
  ];
  if (g.processCount !== null) rows.push([t('col.processes'), String(g.processCount)]);
  tip.replaceChildren(
    h('div', { class: 'tip-title', text: `${g.host} / GPU ${g.index}` }),
    h('div', { class: 'tip-sub', text: [g.model, t(`state.${g.state}`), g.hot && t('state.hot')].filter(Boolean).join(', ') }),
    h('dl', {}, rows.flatMap(([label, value]) => [h('dt', { text: label }), h('dd', { text: value })])),
  );
  tip.hidden = false;
  const box = el.getBoundingClientRect();
  const size = tip.getBoundingClientRect();
  let left = box.left + box.width / 2 - size.width / 2;
  left = Math.max(8, Math.min(window.innerWidth - size.width - 8, left));
  let top = box.top - size.height - 8;
  if (top < 8) top = box.bottom + 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTip() {
  tipTarget = null;
  $('tip').hidden = true;
}

// ---------- tables ----------

function utilCell(value) {
  const bar = h('i');
  bar.style.width = `${Math.min(100, Math.max(0, value ?? 0))}%`;
  return h('span', { class: 'cell-meter' }, h('span', { class: 'meter' }, bar), h('span', { class: 'num', text: fmt.pct(value) }));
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
      const button = h('button', { type: 'button', class: 'sort', 'data-dir': active ? sort.dir : null }, c.label, icon('sort'));
      button.addEventListener('click', () => {
        const numeric = rows.length > 0 && typeof c.sort(rows[0]) === 'number';
        state.sort[tableName] = active ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: numeric ? 'desc' : 'asc' };
        render();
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
  host.replaceChildren(h('table', {}, h('thead', {}, head), h('tbody', {}, body)));
}

function renderLogs() {
  const snap = state.snapshot;
  const processes = snap.processes || [];
  for (const [name, count] of [['processes', snap.processes ? processes.length : null], ['gpus', snap.summary.gpus]]) {
    const tab = $(`tab-${name}`);
    tab.setAttribute('aria-selected', String(state.tab === name));
    tab.replaceChildren(t(`tab.${name}`), count === null ? '' : h('span', { class: 'num', text: String(count) }));
  }

  const host = $('log-table');
  const empty = (title, body) => host.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: title }), body && h('span', { text: body })));
  const focusedGpu = state.focus.type === 'gpu' ? state.focus.id : null;
  const hostSort = (row, index) => `${row.host} ${String(index ?? 0).padStart(3, '0')}`;

  if (state.tab === 'gpus') {
    const stateOrder = { active: 0, idle: 1, free: 2 };
    renderTable(
      host,
      'gpus',
      [
        { key: 'host', label: t('col.host'), sort: (g) => hostSort(g, g.index), cell: (g) => mono(g.host) },
        { key: 'gpu', label: t('col.gpu'), cell: (g) => h('button', { type: 'button', class: 'row-btn', 'aria-label': gpuAriaLabel(g) }, h('span', { class: 'chip', text: String(g.index) })) },
        { key: 'model', label: t('col.model'), sort: (g) => g.model, cell: (g) => g.model },
        { key: 'state', label: t('col.state'), sort: (g) => stateOrder[g.state], cell: (g) => stateCell(g.state, g.hot) },
        { key: 'util', label: t('col.util'), sort: (g) => g.util ?? -1, cell: (g) => utilCell(g.util) },
        { key: 'mem', label: t('col.mem'), align: 'right', sort: (g) => g.memUsed ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.bytesOf(g.memUsed, g.memTotal) }) },
        { key: 'temp', label: t('col.temp'), align: 'right', sort: (g) => g.temp ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.temp(g.temp) }) },
        { key: 'power', label: t('col.power'), align: 'right', sort: (g) => g.power ?? -1, cell: (g) => h('span', { class: 'num', text: fmt.watts(g.power) }) },
        ...(snap.processes ? [{ key: 'processes', label: t('col.processes'), align: 'right', sort: (g) => g.processCount ?? 0, cell: (g) => h('span', { class: 'num', text: String(g.processCount ?? 0) }) }] : []),
      ],
      allGpus(),
      (g) => ({ click: g.id, selected: g.id === focusedGpu }),
    );
    return;
  }

  if (!snap.processes) {
    empty(t('empty.noProcesses.title'), t('empty.noProcesses.body'));
    return;
  }
  if (!processes.length) {
    empty(t('empty.noProcessesNow'), '');
    return;
  }
  renderTable(
    host,
    'processes',
    [
      { key: 'host', label: t('col.host'), sort: (p) => hostSort(p, p.gpuIndex), cell: (p) => mono(p.host || '–') },
      { key: 'gpu', label: t('col.gpu'), cell: (p) => h('span', { class: 'chip', text: String(p.gpuIndex ?? '–') }) },
      { key: 'pid', label: t('col.pid'), sort: (p) => p.pid, cell: (p) => h('span', { class: 'mono num', text: String(p.pid) }) },
      { key: 'user', label: t('col.user'), sort: (p) => p.user, cell: (p) => mono(p.user || '–') },
      { key: 'command', label: t('col.command'), sort: (p) => p.command, wrap: true, cell: (p) => h('button', { type: 'button', class: 'row-btn mono', text: p.command || '–' }) },
      { key: 'util', label: t('col.util'), sort: (p) => p.util ?? -1, cell: (p) => utilCell(p.util) },
      { key: 'mem', label: t('col.mem'), align: 'right', sort: (p) => p.memUsed ?? -1, cell: (p) => h('span', { class: 'num', text: fmt.bytes(p.memUsed) }) },
    ],
    processes,
    (p) => ({ click: p.gpuIndex === null ? null : p.gpuId, selected: p.gpuId === focusedGpu }),
  );
}

// ---------- wiring ----------

function render() {
  renderHeader();
  renderBanner();
  if (!state.snapshot) return;
  renderCore();
  renderBays();
  renderLogs();
  if (tipTarget?.isConnected) showTip(tipTarget);
  else hideTip();
}

function bind() {
  $('lang-select').addEventListener('change', (e) => {
    setLang(e.target.value);
    applyStatic();
    tickClock();
    render();
  });
  $('tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('button')?.dataset.tab;
    if (!tab) return;
    state.tab = tab;
    render();
  });
  $('log-table').addEventListener('click', (e) => {
    const id = e.target.closest('tr[data-click]')?.dataset.click;
    if (!id) return;
    setFocus(state.focus.type === 'gpu' && state.focus.id === id ? { type: 'all' } : { type: 'gpu', id });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.focus.type !== 'all') setFocus({ type: 'all' });
  });
  window.addEventListener('scroll', hideTip, { passive: true });
}

initLang();
applyStatic();
bind();
tickClock();
setInterval(tickClock, 1000);
render();
refresh();
