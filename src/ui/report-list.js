// How a report looks in a list, on the first screen and on the profile pages, and the small helpers
// both pages build themselves with.
import { formatAge } from '../alerts/nearby.js';
import { kindOf, symbolNode } from '../map/report-symbols.js';
import { distanceText } from './near-model.js';

/** Builds an element. Text always goes in as text, never as markup. */
export function make(tag, { text = '', className = '', ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const age = (at) => make('time', { text: formatAge(Date.now() - at), datetime: new Date(at).toISOString(), 'data-at': String(at), title: new Date(at).toLocaleString() });
export const outLink = (href, text) => (href ? make('a', { href, target: '_blank', rel: 'noopener noreferrer', text }) : make('span', { text }));

export async function getJson(url, timeoutMs = 20000) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// How sure, then who. The full wording is in the opened row.
const SURE_WORDS = { checked: 'Checked by', early: 'Automatic, from', listed: 'Listed by' };
const sourceLine = (row) => `${SURE_WORDS[row.sure]} ${row.source}`;

/** The sentences behind one report: what it is, how sure, when. */
export function reportFacts(row) {
  return [
    `${row.magnitude === null ? '' : `${row.title}. `}${row.text}.`,
    ...(row.felt ? [`${row.felt}.`] : []),
    `${row.ongoing ? 'Still going. Last update' : 'Reported for'} ${new Date(row.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. ${row.severity === 'unknown' ? 'Not rated.' : `Rated ${row.severity}.`}`,
  ];
}

/**
 * One row. Opened when `picked`, with `actions` under its facts.
 * `tag` is a word or two at the top right, used when there is no distance to show there.
 */
export function reportRow(row, { picked = false, actions = [], tag = '', onPick, onHover = () => {} }) {
  const quake = row.magnitude !== null;
  const mark = make('span', { className: 'near-mark', 'data-severity': row.severity, 'aria-hidden': 'true' }, quake ? row.magnitude.toFixed(1) : symbolNode(row.kind));
  // An earthquake is known by where it was. Everything else has a name, and a warning's name can carry its area.
  const title = quake ? row.where || row.title : row.where ? row.title.replace(/: .*$/, '') : row.title;
  const pair = (left, right) => make('span', { className: 'near-pair' }, left, ...(right ? [right] : []));
  const corner = Number.isFinite(row.distanceKm) ? distanceText(row.distanceKm) : tag;
  const button = make('button', { type: 'button', 'aria-expanded': String(picked) }, mark,
    make('span', { className: 'near-body' },
      pair(make('strong', { text: title }), corner ? make('span', { className: 'near-far', text: corner }) : null),
      ...(quake ? [] : [make('span', { className: 'near-line', text: row.where || kindOf(row.kind).one })]),
      pair(make('span', { className: 'near-line', text: sourceLine(row) }), age(row.at))));
  button.addEventListener('click', () => onPick(picked ? null : row.id));
  button.addEventListener('pointerenter', () => onHover(row.id));
  button.addEventListener('pointerleave', () => onHover(null));
  const open = picked ? [make('div', { className: 'near-more-facts' }, ...reportFacts(row).map((text) => make('p', { text })), make('div', { className: 'near-actions' }, ...actions))] : [];
  return make('li', { className: `near-row${picked ? ' is-picked' : ''}`, 'data-id': row.id }, button, ...open);
}
