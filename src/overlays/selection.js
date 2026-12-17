// The chosen layers are saved and shared as ids only: never features, coordinates or keys.
import { ID_PATTERN } from './definitions.js';

export const STORAGE_KEY = 'live-map.overlays.v1';
export const URL_PARAM = 'layers';
const MAX_IDS = 200;

export function parseIds(value, known) {
  if (typeof value !== 'string' || !value) return [];
  const ids = [];
  for (const part of value.split(',').slice(0, MAX_IDS)) {
    const id = part.trim();
    if (ID_PATTERN.test(id) && (!known || known.has(id)) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

// URL wins over storage so a shared link shows what its sender saw. `null` means "no choice made".
export function readSelection({ search = '', storage = null, known = null } = {}) {
  let params = null;
  try { params = new URLSearchParams(search); } catch { params = null; }
  if (params?.has(URL_PARAM)) return { ids: parseIds(params.get(URL_PARAM), known), opacity: {}, from: 'url' };
  let saved = null;
  try { saved = JSON.parse(storage?.getItem?.(STORAGE_KEY) || 'null'); } catch { saved = null; }
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.on)) return { ids: null, opacity: {}, from: 'none' };
  const ids = parseIds(saved.on.filter((id) => typeof id === 'string').join(','), known);
  const opacity = {};
  if (saved.opacity && typeof saved.opacity === 'object') {
    for (const [id, value] of Object.entries(saved.opacity)) {
      if (ID_PATTERN.test(id) && (!known || known.has(id)) && Number.isFinite(value) && value > 0 && value <= 1) opacity[id] = value;
    }
  }
  return { ids, opacity, from: 'storage' };
}

export function writeSelection(storage, ids, opacity = {}) {
  const kept = {};
  for (const id of ids) if (Number.isFinite(opacity[id]) && opacity[id] < 1) kept[id] = Math.round(opacity[id] * 100) / 100;
  return Boolean(storage?.setItem?.(STORAGE_KEY, JSON.stringify({ on: ids.slice(0, MAX_IDS), opacity: kept })));
}

export function shareUrl(href, ids) {
  let url;
  try { url = new URL(href); } catch { return ''; }
  if (ids.length) url.searchParams.set(URL_PARAM, ids.join(','));
  else url.searchParams.delete(URL_PARAM);
  return url.href;
}
