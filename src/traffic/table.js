// Virtual contact table: only the rows in view (plus a few either side) exist in the DOM, so several thousand
// contacts scroll smoothly. Row height is fixed. Up and Down move between rows, Home and End jump, Enter or
// a click selects. Built with the shared h() helper: text is always set as text, never parsed as HTML.
import {h, clear} from '../motion/dom.js';
import {ageText} from './contacts.js';

export const ROW_HEIGHT = 48;
const OVERSCAN = 6;

export const COLUMNS = Object.freeze([
  {key: 'name', label: 'Contact'},
  {key: 'kind', label: 'Type', className: 'lm-traffic-col-kind'},
  {key: 'altitudeFt', label: 'Alt ft / status', short: 'Alt / status'},
  {key: 'speedKn', label: 'Speed kn', short: 'Kn'},
  {key: 'ageS', label: 'Last report', short: 'Age'},
  {key: 'id', label: 'Hex / MMSI', className: 'lm-traffic-col-id'},
]);

export function altitudeCell(row) {
  if (row.kind === 'vessel') return row.navStatus || 'Status not in feed';
  if (row.onGround === true) return 'On ground';
  return row.altitudeFt == null ? 'Unknown' : row.altitudeFt.toLocaleString('en');
}

function cells(row) {
  return [
    `${row.kind === 'vessel' ? '▴' : '✈'} ${row.name}${row.squawk && row.emergency ? ` · squawk ${row.squawk}` : ''}`,
    row.kind === 'vessel' ? (row.vesselType || 'Vessel') : 'Aircraft',
    altitudeCell(row),
    row.speedKn == null ? 'Unknown' : String(Math.round(row.speedKn)),
    ageText(row.ageS),
    row.hex || row.mmsi || '—',
  ];
}

export function createContactTable({onActivate, onSort, label = 'Loaded aircraft and vessels'}) {
  let rows = [];
  let activeId = null;
  let focusIndex = 0;
  let frame = 0;
  let sortKey = 'ageS';
  let sortDir = 'asc';

  const headerCells = COLUMNS.map((col) => h('div', {role: 'columnheader', class: col.className || null, 'aria-sort': 'none'},
    h('button', {type: 'button', class: 'lm-traffic-sort', 'aria-label': `Sort by ${col.label}`, title: col.label, onclick: () => onSort?.(col.key)}, col.short || col.label)));
  const header = h('div', {role: 'rowgroup', class: 'lm-traffic-head'}, h('div', {role: 'row', 'aria-rowindex': '1', class: 'lm-traffic-row'}, headerCells));
  const spacer = h('div', {class: 'lm-traffic-spacer'});
  const body = h('div', {role: 'rowgroup', class: 'lm-traffic-body'}, spacer);
  const viewport = h('div', {class: 'lm-traffic-viewport', tabindex: '-1'}, body);
  const empty = h('p', {class: 'lm-traffic-empty', hidden: true});
  const root = h('div', {class: 'lm-traffic-table', role: 'table', 'aria-label': label, 'aria-rowcount': '1'}, header, viewport, empty);

  function render() {
    frame = 0;
    const height = viewport.clientHeight || ROW_HEIGHT * 10;
    const first = Math.max(0, Math.floor(viewport.scrollTop / ROW_HEIGHT) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((viewport.scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
    const hadFocus = body.contains(document.activeElement);
    for (const node of Array.from(body.children)) if (node !== spacer) node.remove();
    // The roving tab stop stays on a row that exists, so Tab always reaches the table.
    const tabbable = focusIndex >= first && focusIndex < last ? focusIndex : first;
    for (let i = first; i < last; i++) {
      const row = rows[i];
      const values = cells(row);
      const button = h('button', {type: 'button', class: 'lm-traffic-pick', tabindex: i === tabbable ? '0' : '-1', 'data-index': i,
        'aria-label': `${values[0]}. ${row.kind === 'vessel' ? 'Vessel' : 'Aircraft'}. ${COLUMNS[2].label}: ${values[2]}. Speed: ${values[3]} knots. Last report ${values[4]} ago.`,
        'aria-pressed': row.id === activeId ? 'true' : 'false', onclick: () => { focusIndex = i; onActivate?.(row); }}, values[0]);
      const line = h('div', {role: 'row', class: `lm-traffic-row${row.id === activeId ? ' lm-active' : ''}${row.emergency ? ' lm-traffic-alert' : ''}`, 'aria-rowindex': String(i + 2)},
        h('div', {role: 'cell'}, button),
        ...values.slice(1).map((value, c) => h('div', {role: 'cell', class: COLUMNS[c + 1].className || null}, value)));
      line.style.top = `${i * ROW_HEIGHT}px`;
      body.append(line);
    }
    if (hadFocus) body.querySelector(`[data-index="${focusIndex}"]`)?.focus({preventScroll: true});
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
  viewport.addEventListener('scroll', schedule, {passive: true});

  function moveFocus(index) {
    if (!rows.length) return;
    focusIndex = Math.max(0, Math.min(rows.length - 1, index));
    const top = focusIndex * ROW_HEIGHT;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (top + ROW_HEIGHT > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = top + ROW_HEIGHT - viewport.clientHeight;
    render();
    body.querySelector(`[data-index="${focusIndex}"]`)?.focus({preventScroll: true});
  }

  body.addEventListener('focusin', (event) => {
    const index = Number(event.target?.dataset?.index);
    if (Number.isInteger(index)) focusIndex = index;
  });
  body.addEventListener('keydown', (event) => {
    const page = Math.max(1, Math.floor(viewport.clientHeight / ROW_HEIGHT) - 1);
    const steps = {ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page};
    if (event.key in steps) { event.preventDefault(); moveFocus(focusIndex + steps[event.key]); }
    else if (event.key === 'Home') { event.preventDefault(); moveFocus(0); }
    else if (event.key === 'End') { event.preventDefault(); moveFocus(rows.length - 1); }
  });

  return {
    element: root,
    setRows(next, {active = activeId, emptyText = 'No contacts match.'} = {}) {
      const keep = rows[focusIndex]?.id;
      rows = next;
      activeId = active;
      const kept = keep == null ? -1 : rows.findIndex((row) => row.id === keep);
      focusIndex = kept >= 0 ? kept : Math.min(focusIndex, Math.max(0, rows.length - 1));
      spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
      root.setAttribute('aria-rowcount', String(rows.length + 1));
      empty.hidden = rows.length > 0;
      empty.textContent = emptyText;
      viewport.hidden = rows.length === 0;
      render();
    },
    setSort(key, dir) {
      sortKey = key;
      sortDir = dir;
      COLUMNS.forEach((col, i) => headerCells[i].setAttribute('aria-sort', col.key === sortKey ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'));
    },
    refresh: render,
    destroy() { cancelAnimationFrame(frame); clear(root); },
  };
}
