// How a report looks in a list, on the first screen and on the profile pages, and the small helpers
// both pages build themselves with.
import { formatAge } from '../alerts/nearby.js';
import { kindOf, symbolNode } from '../map/report-symbols.js';
import { distanceText, outletCount } from './near-model.js';

/** Builds an element. Text always goes in as text, never as markup. */
export function make(tag, { text = '', className = '', ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** Builds a drawn element. */
export function shape(tag, attributes, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

/** "3 h ago" inside a week or so, then the date. */
export const ageText = (at) => (Date.now() - at < 9 * 86400000 ? formatAge(Date.now() - at) : new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }));
const age = (at) => make('time', { text: ageText(at), datetime: new Date(at).toISOString(), 'data-at': String(at), title: new Date(at).toLocaleString() });
export const outLink = (href, text) => (href ? make('a', { href, target: '_blank', rel: 'noopener noreferrer', text }) : make('span', { text }));
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The globe's colours, read from the page's stylesheet. */
export function globeColours(page) {
  const css = getComputedStyle(page), colour = (name) => css.getPropertyValue(name).trim();
  return {
    critical: colour('--critical'), high: colour('--high'), medium: colour('--medium'), low: colour('--low'), unknown: colour('--unknown'),
    ground: colour('--chart-paper'), ink: colour('--chart-ink'), picked: colour('--chart-overprint'), plain: colour('--chart-sheet'), line: colour('--chart-rule-strong'), font: colour('--font-display'),
  };
}

// How sure, then who. The full wording is in the opened row.
const SURE_WORDS = { checked: 'Checked by', early: 'Automatic, from', listed: 'Listed by' };
const sourceLine = (row) => (row.news ? `${row.news.outlets === 1 ? 'Headline' : 'Headlines'} from ${outletCount(row)}` : `${SURE_WORDS[row.sure]} ${row.source}`);

const localTime = (at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Profiles keep local time. The atlas passes the same clock it prints beside the map. */
export function reportFacts(row, { when = localTime, label = row.ongoing ? 'Last update' : 'Reported for' } = {}) {
  if (row.news) {
    const where = { country: 'The headlines name no town, so it has no mark on the map.', region: `The mark is the middle of ${row.where}, not the exact place.`, town: '' }[row.news.level];
    const later = row.news.last > row.at ? `, newest ${when(row.news.last)}` : '';
    return [`${row.text}.`, ...(where ? [where] : []), `First headline seen ${when(row.at)}${later}. Not rated.`];
  }
  return [
    `${row.magnitude === null ? '' : `${row.title}. `}${row.text}.`,
    ...(row.felt ? [`${row.felt}.`] : []),
    `${row.ongoing ? 'Still going. ' : ''}${label} ${when(row.at)}. ${row.severity === 'unknown' ? 'Not rated.' : `Rated ${row.severity}.`}`,
  ];
}

/** The other headlines behind a news report, as links. */
export function headlineList(row) {
  const others = (row.news?.reports || []).filter((one) => one.url !== row.sourceUrl);
  return others.length ? [make('ul', { className: 'near-headlines' }, ...others.map((one) => make('li', {}, outLink(one.url, one.title), make('span', { text: one.outlet }))))] : [];
}

/**
 * One row. Opened when `picked`, with `actions` under its facts.
 * `tag` is a word or two at the top right, used when there is no distance to show there.
 */
export function reportRow(row, { picked = false, actions = [], tag = '', isNew = false, clock, onPick, onHover = () => {} }) {
  const quake = row.magnitude !== null;
  const mark = make('span', { className: 'near-mark', 'data-severity': row.severity, 'aria-hidden': 'true' }, quake ? row.magnitude.toFixed(1) : symbolNode(row.kind));
  // An earthquake is known by where it was. Everything else has a name, and a warning's name can carry its area.
  const title = quake ? row.where || row.title : row.where && !row.news ? row.title.replace(/: .*$/, '') : row.title;
  const pair = (left, right) => make('span', { className: 'near-pair' }, left, ...(right ? [right] : []));
  // A story is placed at the middle of its town, so metres would be made up.
  const far = row.news && row.distanceKm < 10 ? 'In this area' : distanceText(row.news ? Math.round(row.distanceKm) : row.distanceKm);
  const corner = Number.isFinite(row.distanceKm) ? far : tag;
  const button = make('button', { type: 'button', 'aria-expanded': String(picked) }, mark,
    make('span', { className: 'near-body' },
      pair(make('strong', { text: title }, ...(isNew ? [make('em', { className: 'near-new', text: 'New' })] : [])), corner ? make('span', { className: 'near-far', text: corner }) : null),
      ...(quake ? [] : [make('span', { className: 'near-line', text: row.where || kindOf(row.kind).one })]),
      pair(make('span', { className: 'near-line', text: sourceLine(row) }), age(row.at))));
  button.addEventListener('click', () => onPick(picked ? null : row.id));
  button.addEventListener('pointerenter', () => onHover(row.id));
  button.addEventListener('pointerleave', () => onHover(null));
  const open = picked ? [make('div', { className: 'near-more-facts' }, ...reportFacts(row, clock).map((text) => make('p', { text })), ...headlineList(row), make('div', { className: 'near-actions' }, ...actions))] : [];
  return make('li', { className: `near-row${picked ? ' is-picked' : ''}`, 'data-id': row.id }, button, ...open);
}
