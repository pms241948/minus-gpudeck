// A small single-series line chart drawn as SVG, and a sparkline.
// One y axis, hairline grid, 2px line over a soft wash, and a crosshair that
// the caller drives so several charts can share it.

const SVG_NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 108;
const PAD = { left: 40, right: 10, top: 8, bottom: 20 };

function svgEl(name, attrs = {}, text) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Path data for points, lifting the pen over gaps (non-finite values). */
function tracePath(points, x, y) {
  const segments = [];
  let current = [];
  for (const [t, v] of points) {
    if (Number.isFinite(v)) current.push([x(t), y(v)]);
    else if (current.length) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length) segments.push(current);
  return segments;
}

const toPath = (seg) => seg.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');

export function lineChart(svg) {
  let opts = null;
  let width = 0;
  let cursorTime = null;
  let cursorLayer = null;

  const innerWidth = () => width - PAD.left - PAD.right;
  const x = (time) => PAD.left + ((time - opts.start) / (opts.end - opts.start || 1)) * innerWidth();
  const y = (v) => PAD.top + (1 - (v - opts.min) / (opts.max - opts.min || 1)) * (HEIGHT - PAD.top - PAD.bottom);

  function nearest(time) {
    if (!opts) return null;
    let best = null;
    for (const p of opts.points) {
      if (!Number.isFinite(p[1])) continue;
      if (!best || Math.abs(p[0] - time) < Math.abs(best[0] - time)) best = p;
    }
    return best;
  }

  function drawCursor() {
    if (!cursorLayer) return;
    cursorLayer.replaceChildren();
    if (cursorTime === null) return;
    const p = nearest(cursorTime);
    if (!p) return;
    const px = x(p[0]);
    cursorLayer.append(
      svgEl('line', { class: 'cursor', x1: px, x2: px, y1: PAD.top, y2: HEIGHT - PAD.bottom }),
      svgEl('circle', { class: 'dot', cx: px, cy: y(Math.min(opts.max, Math.max(opts.min, p[1]))), r: 4.5 }),
    );
  }

  function draw() {
    svg.replaceChildren();
    cursorLayer = null;
    if (!opts || width < 80) return;
    svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    svg.setAttribute('height', HEIGHT);

    const bottom = HEIGHT - PAD.bottom;
    for (const tick of opts.ticks) {
      const py = y(tick);
      svg.append(
        svgEl('line', { class: 'grid', x1: PAD.left, x2: width - PAD.right, y1: py, y2: py }),
        svgEl('text', { x: PAD.left - 7, y: py, 'text-anchor': 'end', 'dominant-baseline': 'central' }, opts.tickFormat(tick)),
      );
    }
    const mid = (opts.start + opts.end) / 2;
    svg.append(
      svgEl('text', { x: PAD.left, y: HEIGHT - 4, 'text-anchor': 'start' }, opts.timeFormat(opts.start)),
      svgEl('text', { x: x(mid), y: HEIGHT - 4, 'text-anchor': 'middle' }, opts.timeFormat(mid)),
      svgEl('text', { x: width - PAD.right, y: HEIGHT - 4, 'text-anchor': 'end' }, opts.timeFormat(opts.end)),
    );

    const clampY = (v) => y(Math.min(opts.max, Math.max(opts.min, v)));
    const valid = opts.points.filter((p) => Number.isFinite(p[1]));
    if (!valid.length && opts.emptyLabel) {
      svg.append(svgEl('text', { x: PAD.left + innerWidth() / 2, y: (PAD.top + bottom) / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, opts.emptyLabel));
    }
    for (const seg of tracePath(opts.points, x, clampY)) {
      const first = seg[0];
      const last = seg[seg.length - 1];
      svg.append(svgEl('path', { class: 'area', d: `${toPath(seg)}L${last[0].toFixed(1)} ${bottom}L${first[0].toFixed(1)} ${bottom}Z` }));
    }
    // A named limit runs over the wash and under the data line.
    if (opts.reference && opts.reference.value > opts.min && opts.reference.value < opts.max) {
      const py = y(opts.reference.value);
      // The label sits on the side of the line the data is not on.
      const above = !valid.length || valid[valid.length - 1][1] < opts.reference.value;
      svg.append(
        svgEl('line', { class: 'ref', x1: PAD.left, x2: width - PAD.right, y1: py, y2: py }),
        svgEl('text', { x: width - PAD.right, y: above ? py - 5 : py + 13, 'text-anchor': 'end' }, opts.reference.label),
      );
    }
    for (const seg of tracePath(opts.points, x, clampY)) {
      svg.append(svgEl('path', { class: 'line', d: seg.length > 1 ? toPath(seg) : `${toPath(seg)}h0.01` }));
    }
    cursorLayer = svgEl('g');
    svg.append(cursorLayer);
    drawCursor();
  }

  new ResizeObserver(() => {
    const w = Math.round(svg.clientWidth);
    if (w && w !== width) {
      width = w;
      draw();
    }
  }).observe(svg);

  return {
    /**
     * @param {object} next
     * @param {Array<[number, number]>} next.points  [unix seconds, value]
     * @param {number} next.start @param {number} next.end  x domain
     * @param {number} next.min @param {number} next.max   y domain
     * @param {number[]} next.ticks
     * @param {(v: number) => string} next.tickFormat
     * @param {(t: number) => string} next.timeFormat
     * @param {{value: number, label: string}} [next.reference]
     * @param {string} [next.emptyLabel]  shown when there is nothing to plot
     */
    update(next) {
      opts = next;
      width = Math.round(svg.clientWidth) || width;
      draw();
    },
    setCursor(time) {
      cursorTime = time;
      drawCursor();
    },
    nearest,
    timeAt(clientX) {
      if (!opts || !width) return null;
      const rect = svg.getBoundingClientRect();
      const ratio = (clientX - rect.left - PAD.left) / innerWidth();
      return opts.start + Math.min(1, Math.max(0, ratio)) * (opts.end - opts.start);
    },
    step(direction) {
      if (!opts) return null;
      const valid = opts.points.filter((p) => Number.isFinite(p[1]));
      if (!valid.length) return null;
      const at = cursorTime === null ? -1 : valid.indexOf(nearest(cursorTime));
      const next = at < 0 ? valid.length - 1 : Math.min(valid.length - 1, Math.max(0, at + direction));
      return valid[next][0];
    },
  };
}

/** Upper bound for an axis: the next 1, 2, 2.5 or 5 times a power of ten. */
export function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (value <= m * power) return m * power;
  }
  return 10 * power;
}

/** Round tick values from min up to max: the widest clean step that still gives two intervals. */
export function niceTicks(min, max) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const power = 10 ** Math.floor(Math.log10(span));
  let step = power / 10;
  for (const m of [0.1, 0.2, 0.25, 0.4, 0.5, 1, 2, 2.5, 4, 5]) {
    if (span / (m * power) >= 2) step = m * power;
  }
  const ticks = [];
  for (let v = min; v <= max + step * 1e-6; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** A trend line with the latest point marked. Returns an <svg>. */
export function sparkline(points) {
  const W = 96;
  const H = 28;
  const svg = svgEl('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const valid = points.filter((p) => Number.isFinite(p[1]));
  if (valid.length < 2) return svg;
  const t0 = valid[0][0];
  const t1 = valid[valid.length - 1][0];
  let lo = Math.min(...valid.map((p) => p[1]));
  let hi = Math.max(...valid.map((p) => p[1]));
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const px = (t) => 3 + ((t - t0) / (t1 - t0 || 1)) * (W - 8);
  const py = (v) => 4 + (1 - (v - lo) / (hi - lo)) * (H - 8);
  svg.append(
    svgEl('path', { d: toPath(valid.map(([t, v]) => [px(t), py(v)])) }),
    svgEl('circle', { cx: px(t1), cy: py(valid[valid.length - 1][1]), r: 3 }),
  );
  return svg;
}
