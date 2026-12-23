// The request flow: one lane per served model, drawn on a canvas.
//
//   [ waiting ]|[ running ............................ ]|
//
// Left of the gate there is one place per waiting request, as many places as
// the number that gets a model flagged; they fill up from the gate outwards. Right of it every dot is one request
// being processed; it travels as fast as that one request produces tokens, so
// a model slowed down by its load visibly slows down. The port at the right
// end lights up whenever a dot leaves.
//
// Shown only at motion level "full".

const QUEUE_SHARE = 0.2; // of the lane's width, left of the gate
const QUEUE_MIN = 96; // and never narrower than this; motion.css places the head by the same two numbers
const PLACES = 10; // places for waiting requests, at most
const MAX_RUNNING = 80;
const SPAWN_EVERY = 0.08; // seconds between two dots entering at the gate
const FAST = 80; // tokens per second of one request that count as full speed

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function cssColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/**
 * @param {Element} host  where the lanes go
 * @param {(model: string) => void} onSelect  a lane was clicked
 */
export function createFlow(host, onSelect) {
  const lanes = new Map(); // model name -> lane
  const head = document.createElement('div');
  head.className = 'flow-head';
  const title = document.createElement('span');
  const zones = document.createElement('span');
  zones.className = 'flow-zones';
  const waitingLabel = document.createElement('span');
  const runningLabel = document.createElement('span');
  zones.append(waitingLabel, runningLabel);
  const rateLabel = document.createElement('span');
  rateLabel.className = 'flow-rate';
  head.append(title, zones, rateLabel);
  const body = document.createElement('div');
  body.className = 'flow-lanes';
  host.append(head, body);

  let active = false;
  let frame = 0;
  let last = 0;
  let limit = 10; // waiting requests at which a model is flagged
  const ink = {
    track: 'rgba(255, 255, 255, 0.07)',
    place: 'rgba(255, 255, 255, 0.13)',
    gate: cssColor('--ink-2'),
    text: cssColor('--ink-2'),
    strong: cssColor('--ink'),
    warning: cssColor('--warning'),
  };

  function buildLane(name) {
    const row = document.createElement('div');
    row.className = 'flow-lane';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'flow-name';
    const key = document.createElement('span');
    const label = document.createElement('span');
    label.className = 'mono';
    button.append(key, label);
    button.addEventListener('click', () => onSelect(name));
    const canvas = document.createElement('canvas');
    canvas.className = 'flow-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const rate = document.createElement('span');
    rate.className = 'flow-rate num';
    row.append(button, canvas, rate);
    const lane = {
      row, button, key, label, canvas, rate,
      ctx: canvas.getContext('2d'),
      width: 0, height: 0, dot: 3, color: '#888',
      dots: [], seeded: false, sinceSpawn: 0,
      speed: 0, places: [], port: 0,
      target: { running: 0, waiting: 0, speed: 0 },
    };
    new ResizeObserver(() => {
      const ratio = window.devicePixelRatio || 1;
      lane.width = canvas.clientWidth;
      lane.height = canvas.clientHeight;
      // motion.css sets the lane's height by the room there is; the dots follow it.
      lane.dot = lane.height >= 32 ? 4 : lane.height >= 26 ? 3.5 : lane.height >= 21 ? 3 : 2.5;
      canvas.width = Math.round(lane.width * ratio);
      canvas.height = Math.round(lane.height * ratio);
      lane.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(lane);
    }).observe(canvas);
    return lane;
  }

  // Where a dot rides in its lane, as a share of the height, so it holds when the lane is resized.
  const newDot = (p) => ({ p, row: Math.random(), v: 0.8 + Math.random() * 0.4, leaving: false });
  const gateOf = (lane) => Math.min(lane.width, Math.max(QUEUE_MIN, Math.round(lane.width * QUEUE_SHARE)));
  const yOf = (lane, row) => 2 + lane.dot + row * (lane.height - 4 - 2 * lane.dot);

  function advance(lane, dt) {
    const { target, dots } = lane;
    const ease = Math.min(1, dt * 3);
    lane.speed += (target.speed - lane.speed) * ease;
    // As many places as the limit, or ten that stand for a tenth of it each.
    const count = Math.min(PLACES, limit);
    const taken = Math.min(count, Math.ceil((target.waiting * count) / limit));
    lane.places.length = count;
    for (let i = 0; i < count; i++) lane.places[i] = clamp((lane.places[i] ?? 0) + (i < taken ? 1 : -1) * dt * 4, 0, 1);
    lane.port = Math.max(0, lane.port - dt * 3);

    const want = Math.min(MAX_RUNNING, Math.round(target.running));
    // The first reading fills the lane at once; later ones change it at the gate and the exit.
    if (!lane.seeded && lane.width) {
      lane.seeded = true;
      for (let i = 0; i < want; i++) dots.push(newDot(Math.random()));
    }
    let staying = dots.filter((d) => !d.leaving).length;
    lane.sinceSpawn += dt;
    if (staying < want && lane.sinceSpawn >= SPAWN_EVERY) {
      lane.sinceSpawn = 0;
      dots.push(newDot(0));
    }
    // Too many: the ones closest to the exit leave when they reach it.
    for (const d of [...dots].sort((a, b) => b.p - a.p)) {
      if (staying <= want) break;
      if (!d.leaving) {
        d.leaving = true;
        staying -= 1;
      }
    }
    const span = Math.max(1, lane.width - gateOf(lane));
    for (let i = dots.length - 1; i >= 0; i--) {
      const d = dots[i];
      d.p += (lane.speed * d.v * dt) / span;
      if (d.p < 1) continue;
      lane.port = 1;
      if (d.leaving) dots.splice(i, 1);
      else Object.assign(d, newDot(d.p - 1));
    }
  }

  function draw(lane) {
    const { ctx, width: w, height: h, dot } = lane;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const gate = gateOf(lane);
    const waiting = Math.round(lane.target.waiting);
    const over = waiting >= limit;

    // Waiting: one place per request up to the limit, taken from the gate
    // outwards, two to a column. Past the limit every place turns to the
    // warning color and the count beside them says how many there are.
    const columns = Math.ceil(lane.places.length / 2);
    const pitch = 2 * dot + 3; // from one place to the next
    const right = gate - 6 - dot;
    for (let i = 0; i < lane.places.length; i++) {
      const x = right - Math.floor(i / 2) * pitch;
      const y = lane.places.length === 1 ? h / 2 : h / 2 + (i % 2 ? 1 : -1) * (pitch / 2);
      const taken = lane.places[i];
      ctx.fillStyle = ink.place;
      ctx.beginPath();
      ctx.arc(x, y, dot, 0, Math.PI * 2);
      ctx.fill();
      if (taken < 0.02) continue;
      ctx.fillStyle = over ? ink.warning : lane.color;
      ctx.globalAlpha = taken;
      ctx.beginPath();
      ctx.arc(x, y, dot * (0.5 + 0.5 * taken), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.font = `${dot >= 3.5 ? 12 : 11}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = waiting > 0 ? ink.strong : ink.text;
    ctx.fillText(String(waiting), right - (columns - 1) * pitch - dot - 7, h / 2 + 0.5);

    // The lane the requests travel through, its gate and the port they leave by.
    ctx.fillStyle = ink.track;
    ctx.beginPath();
    ctx.roundRect(gate, 1, w - gate, h - 2, 3);
    ctx.fill();
    ctx.fillStyle = ink.gate;
    ctx.fillRect(gate - 1, 0, 2, h);
    ctx.fillStyle = lane.color;
    ctx.globalAlpha = 0.25 + 0.75 * lane.port;
    ctx.beginPath();
    ctx.roundRect(w - 3, 2, 3, h - 4, 1.5);
    ctx.fill();

    const span = w - gate - 4;
    for (const d of lane.dots) {
      const x = gate + 1 + d.p * span;
      const y = yOf(lane, d.row);
      // Dots appear at the gate and dissolve into the port.
      const edge = Math.min(1, (d.p * span) / 10, ((1 - d.p) * span) / 14);
      ctx.globalAlpha = 0.3 * edge;
      ctx.fillRect(x - 3 * dot, y - 0.3 * dot, 3 * dot, 0.6 * dot);
      ctx.globalAlpha = edge;
      ctx.beginPath();
      ctx.arc(x, y, dot, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    if (!active) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    for (const lane of lanes.values()) {
      advance(lane, dt);
      draw(lane);
    }
    frame = requestAnimationFrame(tick);
  }

  return {
    /**
     * @param {object} next
     * @param {Array<{name, label, swatch, color, running, waiting, outputTps, rate}>} next.models
     *   swatch is a class name, color a CSS variable name, rate the output rate as text
     * @param {string|null} next.selected
     * @param {number} next.limit  waiting requests at which a model is flagged
     * @param {{title, waiting, running, rate, limit}} next.text  limit explains the places
     */
    update({ models, selected, limit: nextLimit, text }) {
      limit = Math.max(1, Math.round(nextLimit || 10));
      title.textContent = text.title;
      waitingLabel.textContent = text.waiting;
      runningLabel.textContent = text.running;
      waitingLabel.title = text.limit;
      rateLabel.textContent = text.rate;
      body.classList.toggle('has-selection', selected !== null);
      for (const [name, lane] of lanes) {
        if (models.some((m) => m.name === name)) continue;
        lane.row.remove();
        lanes.delete(name);
      }
      models.forEach((m, i) => {
        let lane = lanes.get(m.name);
        if (!lane) {
          lane = buildLane(m.name);
          lanes.set(m.name, lane);
        }
        if (lane.row !== body.children[i]) body.insertBefore(lane.row, body.children[i] || null);
        lane.key.className = `key ${m.swatch || ''}`.trim();
        lane.label.textContent = m.label;
        lane.button.title = m.name;
        lane.button.setAttribute('aria-pressed', String(selected === m.name));
        lane.row.classList.toggle('selected', selected === m.name);
        lane.rate.textContent = m.rate;
        lane.color = cssColor(m.color);
        // Speed follows the tokens per second of one request, on a fixed scale,
        // so the same model moves slower when its requests do.
        const each = (m.outputTps ?? 0) / Math.max(1, m.running ?? 0);
        lane.target = { running: m.running ?? 0, waiting: m.waiting ?? 0, speed: 14 + 76 * clamp(each / FAST, 0, 1) };
      });
    },
    start() {
      if (active) return;
      active = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    stop() {
      active = false;
      cancelAnimationFrame(frame);
    },
  };
}
