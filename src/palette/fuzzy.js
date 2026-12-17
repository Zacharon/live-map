// Fuzzy matching for the command palette. Every word of the query must match, in any order.
// A word matches as a plain substring (best), or as letters in order ("mrk" finds "Markets").
// Pure functions: no DOM.

const isWordStart = (text, index) => index === 0 || /[\s._:/-]/.test(text[index - 1]);

function matchWord(word, lower, scatter) {
  const at = lower.indexOf(word);
  if (at !== -1) {
    const indices = Array.from({ length: word.length }, (_, i) => at + i);
    return { score: 100 + (at === 0 ? 40 : isWordStart(lower, at) ? 25 : 0) - at * 0.2, indices };
  }
  if (scatter === 'none') return null;
  const indices = [];
  let score = 10;
  let from = 0;
  let last = -2;
  for (const char of word) {
    const found = lower.indexOf(char, from);
    if (found === -1) return null;
    score += 1 + (found === last + 1 ? 3 : 0) + (isWordStart(lower, found) ? 3 : 0) - Math.min(found - from, 6) * 0.3;
    indices.push(found);
    last = found;
    from = found + 1;
  }
  // Letters spread across a whole sentence are noise, not an abbreviation.
  if (scatter === 'tight' && (!isWordStart(lower, indices[0]) || last - indices[0] >= word.length * 2)) return null;
  return { score, indices };
}

/** Returns { score, indices } when every word of the query matches the text, or null.
 * scatter says how letters in order may match: 'any', 'tight' (close together, from a word start) or 'none'. */
export function fuzzyMatch(query, text, { scatter = 'any' } = {}) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const lower = String(text ?? '').toLowerCase();
  if (!words.length) return { score: 0, indices: [] };
  let score = 0;
  const indices = new Set();
  for (const word of words) {
    const match = matchWord(word, lower, scatter);
    if (!match) return null;
    score += match.score;
    for (const index of match.indices) indices.add(index);
  }
  return { score: score - lower.length * 0.05, indices: [...indices].sort((a, b) => a - b) };
}

const KIND_BIAS = { command: 6, tool: 5, view: 4, layer: 4, help: 3, place: 2, contact: 1, report: 0 };

/**
 * Ranks palette items for a query. Items are { id, kind, title, subtitle, keywords }.
 * Title matches beat matches in the subtitle or keywords. With no query, recent ids come first,
 * most recent first, then the rest in their given order.
 * Returns [{ item, score, indices }] where indices mark the matched letters of the title.
 */
export function rankItems(items, query, { recents = [], limit = 50 } = {}) {
  const recentRank = new Map(recents.map((id, index) => [id, index]));
  const bonus = (item) => (recentRank.has(item.id) ? 30 - recentRank.get(item.id) : 0);
  if (!String(query ?? '').trim()) {
    const recent = items.filter((item) => recentRank.has(item.id)).sort((a, b) => recentRank.get(a.id) - recentRank.get(b.id));
    const rest = items.filter((item) => !recentRank.has(item.id));
    return [...recent, ...rest].slice(0, limit).map((item) => ({ item, score: bonus(item), indices: [], recent: recentRank.has(item.id) }));
  }
  const out = [];
  for (const item of items) {
    const title = fuzzyMatch(query, item.title, { scatter: 'tight' });
    const wider = title ? null : fuzzyMatch(query, `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''}`, { scatter: 'none' });
    const match = title || (wider && { score: wider.score - 30, indices: [] });
    if (match) out.push({ item, score: match.score + (KIND_BIAS[item.kind] ?? 0) + bonus(item), indices: title ? title.indices : [], recent: recentRank.has(item.id) });
  }
  out.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return out.slice(0, limit);
}

/** Moves a most-recent-first list of ids: `id` goes to the front, duplicates drop, the list is capped. */
export function pushRecent(list, id, max = 8) {
  return [id, ...list.filter((entry) => entry !== id)].slice(0, max);
}
