// Small pure helpers shared by the Local desk model and views: escaping, counts,
// dates and the one safe way to print a source link. No DOM and no network.
import { safeSourceUrl, sourceLink } from '../sources/source-url.js';

export const escape = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
export const count = (n) => Number(n).toLocaleString('en-US');
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export function toMs(value) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function formatTime(ms, timeZone) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(ms);
}

export function timeTag(ms, timeZone) {
  return `<time datetime="${escape(new Date(ms).toISOString())}">${escape(formatTime(ms, timeZone))}</time>`;
}

// 'YYYY-MM' or 'YYYY-MM-DD' as a calendar label, never shifted by the viewer's zone.
export function monthLabel(key) {
  const [year, month] = String(key).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, 1));
}

export function dayLabel(key) {
  const [year, month, day] = String(key).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day));
}

// How long ago, in the units a person reads at a glance. A time in the future
// (clock skew, or an alert not yet in effect) gets no age rather than a wrong one.
export function ageLabel(ms, now) {
  if (ms === null || !Number.isFinite(now)) return '';
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < -1) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

// The arrow marks a link that opens elsewhere, so it is added only when the
// destination passed the shared URL check.
export const outLink = (url, label) => sourceLink(url, safeSourceUrl(url) ? `${label} ↗` : label, 'local-source');
