// Number and time formatting. Every function returns an en dash for a missing value.
import { getLang } from './i18n.js';

const DASH = '–';
const GIB = 1024 ** 3;
const TIB = 1024 ** 4;

const has = (v) => v !== null && v !== undefined && Number.isFinite(v);

function fixed(v, digits) {
  return v.toLocaleString(getLang(), { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

export const pct = (v) => (has(v) ? `${Math.round(v)}%` : DASH);

/** Unit that suits a quantity of bytes: GiB until a tebibyte, then TiB. */
function unitFor(bytes) {
  return bytes >= TIB ? { size: TIB, name: 'TiB' } : { size: GIB, name: 'GiB' };
}

function scaled(bytes, unit) {
  const v = bytes / unit.size;
  return fixed(v, v >= 100 ? 0 : v >= 10 ? 1 : 2);
}

export function bytes(v) {
  if (!has(v)) return DASH;
  const unit = unitFor(v);
  return `${scaled(v, unit)} ${unit.name}`;
}

/** "73.6 / 80 GiB": both figures in the unit of the larger one. */
export function bytesOf(used, total) {
  if (!has(used)) return DASH;
  if (!has(total) || total <= 0) return bytes(used);
  const unit = unitFor(total);
  return `${scaled(used, unit)} / ${scaled(total, unit)} ${unit.name}`;
}

/** The two parts separately, for a figure with a smaller unit beside it. */
export function bytesParts(used, total) {
  const unit = unitFor(has(total) && total > 0 ? total : used || 0);
  return {
    used: has(used) ? scaled(used, unit) : DASH,
    total: has(total) && total > 0 ? scaled(total, unit) : '',
    unit: unit.name,
  };
}

export function watts(v) {
  if (!has(v)) return DASH;
  return v >= 1000 ? `${fixed(v / 1000, 2)} kW` : `${Math.round(v)} W`;
}

export function wattsParts(v) {
  if (!has(v)) return { value: DASH, unit: '' };
  return v >= 1000 ? { value: fixed(v / 1000, 2), unit: 'kW' } : { value: String(Math.round(v)), unit: 'W' };
}

export const temp = (v) => (has(v) ? `${Math.round(v)}°C` : DASH);

export function clock(seconds, { date = false, withSeconds = false } = {}) {
  const options = { hour: '2-digit', minute: '2-digit', hour12: false };
  if (withSeconds) options.second = '2-digit';
  if (date) Object.assign(options, { month: 'numeric', day: 'numeric' });
  return new Intl.DateTimeFormat(getLang(), options).format(new Date(seconds * 1000));
}
