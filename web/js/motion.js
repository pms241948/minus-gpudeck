// Optional motion: whether the viewer wants it, and the small helpers that
// animate a change of value. At level "off" every helper sets the final state
// at once, so the page looks and behaves as it does without this file.
//
//   off   nothing moves
//   full  values glide to a new reading, what needs attention pulses, and
//         the served models get their request flow

const LEVELS = ['off', 'full'];
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const listeners = new Set();
let level = 'full';

function apply() {
  document.documentElement.dataset.motion = motionLevel();
  for (const listener of listeners) listener();
}

export function initMotion() {
  try {
    const stored = localStorage.getItem('gpudeck.motion');
    // "on" was a level between the two; whoever chose it gets the effects.
    if (stored === 'off') level = 'off';
  } catch {
    /* storage unavailable: the default applies */
  }
  reduced.addEventListener('change', apply);
  apply();
}

export function setMotion(next) {
  if (!LEVELS.includes(next)) return;
  level = next;
  try {
    localStorage.setItem('gpudeck.motion', level);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
  apply();
}

/** The system's "reduce motion" setting wins over the viewer's choice here. */
export const motionForcedOff = () => reduced.matches;
export const motionLevel = () => (reduced.matches ? 'off' : level);
export const motionOn = () => motionLevel() !== 'off';
/** Called whenever the level changes, by choice or by the system setting. */
export const onMotionChange = (listener) => listeners.add(listener);

const numbers = new WeakMap(); // element -> { value, target, frame }

/**
 * Print a number, counting from the one printed before.
 * Returns true when the value moved by 5% or more, for a caller that wants to mark it.
 */
export function setNumber(el, value, format) {
  const state = numbers.get(el);
  const from = state?.value;
  const known = Number.isFinite(value) && Number.isFinite(from);
  if (!motionOn() || !known) {
    if (state) cancelAnimationFrame(state.frame);
    el.textContent = format(value);
    numbers.set(el, { value, target: value, frame: 0 });
    return false;
  }
  if (state.target === value) {
    // Same reading, but its wording may have changed (language, unit).
    if (!state.frame) el.textContent = format(value);
    return false;
  }
  cancelAnimationFrame(state.frame);
  state.target = value;
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / 600);
    state.value = k === 1 ? value : from + (value - from) * (1 - (1 - k) ** 3);
    el.textContent = format(state.value);
    state.frame = k < 1 ? requestAnimationFrame(step) : 0;
  };
  state.frame = requestAnimationFrame(step);
  return Math.abs(value - from) >= 0.05 * Math.max(Math.abs(from), 1e-9);
}

/** Play a one-shot CSS animation tied to a class, again if it is already there. */
export function flash(el, name) {
  if (!motionOn()) return;
  el.classList.remove(name);
  void el.offsetWidth; // restart the animation
  el.classList.add(name);
}

const widths = new Map(); // key -> the width a bar was last drawn at

/** Size a bar that is rebuilt on every reading, starting from its last width so it glides. */
export function growBar(bar, key, percent) {
  const before = widths.get(key);
  widths.set(key, percent);
  if (!motionOn() || before === undefined || before === percent) {
    bar.style.width = `${percent}%`;
    return;
  }
  bar.style.width = `${before}%`;
  requestAnimationFrame(() => {
    bar.style.width = `${percent}%`;
  });
}

/**
 * Keep a list in step with keyed rows: new rows slide in, rows that are gone
 * fade out, the others stay where they are.
 * @param {Element} list
 * @param {Array<{key: string}>} rows
 * @param {(row: object, existing: Element|null) => Element} renderRow  builds the row, or updates the existing one
 */
export function syncList(list, rows, renderRow) {
  const current = new Map([...list.children].filter((el) => !el.classList.contains('leave')).map((el) => [el.dataset.key, el]));
  let anchor = list.firstElementChild;
  const skipLeaving = () => {
    while (anchor && anchor.classList.contains('leave')) anchor = anchor.nextElementSibling;
  };
  for (const row of rows) {
    skipLeaving();
    const existing = current.get(row.key) || null;
    const el = renderRow(row, existing);
    el.dataset.key = row.key;
    current.delete(row.key);
    if (!existing && motionOn()) el.classList.add('enter');
    if (el === anchor) anchor = anchor.nextElementSibling;
    else list.insertBefore(el, anchor);
  }
  for (const el of current.values()) {
    if (!motionOn()) {
      el.remove();
      continue;
    }
    el.classList.add('leave');
    el.inert = true;
    setTimeout(() => el.remove(), 260);
  }
}
