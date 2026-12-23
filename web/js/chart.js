// A small line chart drawn as SVG, and a sparkline.
// One y axis, hairline grid, 2px lines (with a soft wash under a single
// series), and a crosshair that the caller drives so several charts share it.
// The chart fills the element it is given, in both directions.

const SVG_NS = 'http://www.w3.org/2000/svg';
const PAD = { left: 42, right: 8, top: 6, bottom: 18 };
const MIN_HEIGHT = 56;

function svgEl(name, attrs = {}, text) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Runs of consecutive finite points; the pen lifts over gaps. */
function segmentsOf(points, x, y) {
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

/** The point of a series closest in time, or null. */
function closest(points, time) {
  let best = null;
  for (const p of points) {
    if (!Number.isFinite(p[1])) continue;
    if (!best || Math.abs(p[0] - time) < Math.abs(best[0] - time)) best = p;
  }
  return best;
}

export function lineChart(svg) {
  let opts = null;
  let width = 0;
  let height = 0;
  let cursorTime = null;
  let cursorLayer = null;
  let reveal = false; // draw the data in from the left on the next draw

  const innerWidth = () => width - PAD.left - PAD.right;
  const bottom = () => height - PAD.bottom;
  const x = (time) => PAD.left + ((time - opts.start) / (opts.end - opts.start || 1)) * innerWidth();
  const y = (v) => PAD.top + (1 - (v - opts.min) / (opts.max - opts.min || 1)) * (bottom() - PAD.top);
  const clampY = (v) => y(Math.min(opts.max, Math.max(opts.min, v)));

  /** Every sampled time across the series, in order. */
  function times() {
    const set = new Set();
    for (const series of opts.series) for (const p of series.points) if (Number.isFinite(p[1])) set.add(p[0]);
    return [...set].sort((a, b) => a - b);
  }

  /** The sample time closest to a time, with the value of every series there. */
  function nearest(time) {
    if (!opts) return null;
    let at = null;
    for (const series of opts.series) {
      const p = closest(series.points, time);
      if (p && (at === null || Math.abs(p[0] - time) < Math.abs(at - time))) at = p[0];
    }
    if (at === null) return null;
    // A series counts at this time only if it has a sample within one step of it.
    const reach = opts.step ? opts.step * 1.5 : Infinity;
    return {
      time: at,
      values: opts.series.map((series) => {
        const p = closest(series.points, at);
        return { key: series.key, value: p && Math.abs(p[0] - at) <= reach ? p[1] : null };
      }),
    };
  }

  function drawCursor() {
    if (!cursorLayer) return;
    cursorLayer.replaceChildren();
    if (cursorTime === null) return;
    const hit = nearest(cursorTime);
    if (!hit) return;
    const px = x(hit.time);
    cursorLayer.append(svgEl('line', { class: 'cursor', x1: px, x2: px, y1: PAD.top, y2: bottom() }));
    hit.values.forEach(({ value }, i) => {
      if (value === null) return;
      cursorLayer.append(svgEl('circle', { class: `dot ${opts.series[i].color}`, cx: px, cy: clampY(value), r: 4.5 }));
    });
  }

  function draw() {
    svg.replaceChildren();
    cursorLayer = null;
    if (!opts || width < 80 || height < MIN_HEIGHT) return;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    // On a short plot only the first and last tick are labelled.
    const sparse = bottom() - PAD.top < 16 * (opts.ticks.length - 1);
    opts.ticks.forEach((tick, i) => {
      const py = y(tick);
      svg.append(svgEl('line', { class: 'grid', x1: PAD.left, x2: width - PAD.right, y1: py, y2: py }));
      if (sparse && i !== 0 && i !== opts.ticks.length - 1) return;
      svg.append(svgEl('text', { x: PAD.left - 7, y: py, 'text-anchor': 'end', 'dominant-baseline': 'central' }, opts.tickFormat(tick)));
    });
    const mid = (opts.start + opts.end) / 2;
    svg.append(
      svgEl('text', { x: PAD.left, y: height - 3, 'text-anchor': 'start' }, opts.timeFormat(opts.start)),
      svgEl('text', { x: x(mid), y: height - 3, 'text-anchor': 'middle' }, opts.timeFormat(mid)),
      svgEl('text', { x: width - PAD.right, y: height - 3, 'text-anchor': 'end' }, opts.timeFormat(opts.end)),
    );

    const drawn = opts.series.map((series) => ({ series, segments: segmentsOf(series.points, x, clampY) }));
    const plot = svgEl('g');
    const empty = drawn.every((d) => !d.segments.length);
    if (empty && opts.emptyLabel) {
      svg.append(svgEl('text', { x: PAD.left + innerWidth() / 2, y: (PAD.top + bottom()) / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, opts.emptyLabel));
    }
    // A wash under the line says "amount" for one series; under several it would only hide them.
    if (drawn.length === 1) {
      for (const seg of drawn[0].segments) {
        const first = seg[0];
        const last = seg[seg.length - 1];
        plot.append(svgEl('path', { class: `area ${drawn[0].series.color}`, d: `${toPath(seg)}L${last[0].toFixed(1)} ${bottom()}L${first[0].toFixed(1)} ${bottom()}Z` }));
      }
    }
    svg.append(plot);
    // A named limit runs over the wash and under the data lines.
    if (opts.reference && opts.reference.value > opts.min && opts.reference.value < opts.max) {
      const py = y(opts.reference.value);
      const lastValues = opts.series.map((series) => closest(series.points, opts.end)?.[1]).filter(Number.isFinite);
      // The label sits on the side of the line the data is not on.
      const above = !lastValues.length || Math.max(...lastValues) < opts.reference.value;
      svg.append(
        svgEl('line', { class: 'ref', x1: PAD.left, x2: width - PAD.right, y1: py, y2: py }),
        svgEl('text', { class: 'ref-label', x: PAD.left + 4, y: above ? py - 5 : py + 13, 'text-anchor': 'start' }, opts.reference.label),
      );
    }
    const lines = svgEl('g');
    for (const { series, segments } of drawn) {
      for (const seg of segments) {
        lines.append(svgEl('path', { class: `line ${series.color}`, d: seg.length > 1 ? toPath(seg) : `${toPath(seg)}h0.01` }));
      }
    }
    svg.append(lines);
    if (reveal && !empty) {
      reveal = false;
      const frames = [{ clipPath: 'inset(-4px 100% -4px -4px)' }, { clipPath: 'inset(-4px -4px -4px -4px)' }];
      for (const layer of [plot, lines]) layer.animate?.(frames, { duration: 700, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
    }
    cursorLayer = svgEl('g');
    svg.append(cursorLayer);
    drawCursor();
  }

  function measure() {
    const w = Math.round(svg.clientWidth);
    const hgt = Math.round(svg.clientHeight);
    if (!w || !hgt || (w === width && hgt === height)) return false;
    width = w;
    height = hgt;
    return true;
  }

  new ResizeObserver(() => {
    if (measure()) draw();
  }).observe(svg);

  return {
    /**
     * @param {object} next
     * @param {Array<{key: string, color: string, points: Array<[number, number]>}>} next.series
     *   points are [unix seconds, value]; color is a class name (s1 to s8)
     * @param {number} next.start @param {number} next.end  x domain
     * @param {number} [next.step]  seconds between samples
     * @param {number} next.min @param {number} next.max   y domain
     * @param {number[]} next.ticks
     * @param {(v: number) => string} next.tickFormat
     * @param {(t: number) => string} next.timeFormat
     * @param {{value: number, label: string}} [next.reference]
     * @param {string} [next.emptyLabel]  shown when there is nothing to plot
     * @param {boolean} [next.reveal]  draw the data in from the left, once
     */
    update(next) {
      opts = next;
      if (next.reveal) reveal = true;
      measure();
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
    /** Where a time sits on the page, for a tooltip placed beside the crosshair. */
    clientXOf(time) {
      return svg.getBoundingClientRect().left + x(time);
    },
    step(direction) {
      if (!opts) return null;
      const all = times();
      if (!all.length) return null;
      const at = cursorTime === null ? -1 : all.indexOf(nearest(cursorTime)?.time);
      return all[at < 0 ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + direction))];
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

/**
 * A trend line over a soft wash, stretched to the width of its box.
 * The line is scaled to the range of its values, but never closer than a
 * quarter of its peak, so a steady value draws as a level line and not as noise.
 * min and max bound the scale. Returns an <svg>.
 */
export function sparkline(points, min = 0, max = Infinity) {
  const W = 100;
  const H = 24;
  const svg = svgEl('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const valid = points.filter((p) => Number.isFinite(p[1]));
  if (valid.length < 2) return svg;
  const t0 = valid[0][0];
  const t1 = valid[valid.length - 1][0];
  const values = valid.map((p) => p[1]);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const room = Math.max(hi - lo, 0.25 * Math.abs(hi), 1e-9) - (hi - lo);
  lo = Math.max(min, lo - room / 2);
  hi = Math.min(max, Math.max(hi + room / 2, lo + 1e-9));
  const px = (t) => ((t - t0) / (t1 - t0 || 1)) * W;
  const py = (v) => 2 + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - 5);
  const line = toPath(valid.map(([t, v]) => [px(t), py(v)]));
  // Where the line ends, as a share of the height, for a marker laid over it.
  svg.dataset.end = (py(values[values.length - 1]) / H).toFixed(3);
  svg.append(svgEl('path', { class: 'spark-area', d: `${line}L${W} ${H}L0 ${H}Z` }), svgEl('path', { class: 'spark-line', d: line }));
  return svg;
}
