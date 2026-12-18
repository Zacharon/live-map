// Shared timeline: stacked bars per time bin and a brush that filters every view. Drag on the bars,
// use the arrow keys on the focused chart, or type the from and to times.
import { formatTime } from './analysis.js';
import { h, svg, clear } from './dom.js';

const WIDTH = 600;
const HEIGHT = 80;
export const KIND_ORDER = ['report', 'contact', 'feature', 'conflict'];

const toLocalInput = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16) : '');
const fromLocalInput = (value) => {
  const ms = Date.parse(`${value}:00Z`);
  return Number.isFinite(ms) ? ms : null;
};

/** Moves or resizes a brush by whole steps, kept inside the extent. Pure, for keys and tests. */
export function nudgeRange(range, extent, step, { move = 0, grow = 0 } = {}) {
  const base = range || { from: extent.from, to: extent.from + step };
  let from = base.from + move * step;
  let to = base.to + move * step + grow * step;
  if (to - from < step) to = from + step;
  const span = to - from;
  if (from < extent.from) { from = extent.from; to = from + span; }
  if (to > extent.to) { to = extent.to; from = Math.max(extent.from, to - span); }
  return { from, to };
}

export function createTimeline({ onBrush, announce = () => {} }) {
  let state = { bins: [], step: 0, extent: null, range: null, undated: 0 };
  let drag = null;
  const chart = svg('svg', { class: 'lm-inv-timeline-chart', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', tabindex: '0', role: 'slider', 'aria-label': 'Time filter. Arrow keys move it, Shift with arrows widens it, Escape clears it.' });
  const fromInput = h('input', { type: 'datetime-local', 'aria-label': 'From (UTC)', onchange: () => typed() });
  const toInput = h('input', { type: 'datetime-local', 'aria-label': 'To (UTC)', onchange: () => typed() });
  const clearButton = h('button', { type: 'button', onclick: () => set(null, true) }, 'Clear time filter');
  const caption = h('p', { class: 'lm-inv-note' });
  const axis = h('div', { class: 'lm-inv-axis', 'aria-hidden': 'true' });
  const element = h('section', { class: 'lm-inv-timeline', 'aria-label': 'Timeline' },
    chart, axis, h('div', { class: 'lm-inv-row' }, h('label', {}, 'From ', fromInput), h('label', {}, 'To ', toInput), clearButton), caption);

  const xOf = (ms) => ((ms - state.extent.from) / (state.extent.to - state.extent.from)) * WIDTH;
  const msOf = (clientX) => {
    const box = chart.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - box.left) / (box.width || 1)));
    return state.extent.from + fraction * (state.extent.to - state.extent.from);
  };
  const snap = (ms) => Math.round((ms - state.bins[0].from) / state.step) * state.step + state.bins[0].from;

  function set(range, notify) {
    state.range = range;
    draw();
    if (notify) {
      onBrush(range);
      announce(range ? `Time filter ${formatTime(range.from)} to ${formatTime(range.to)}.` : 'Time filter cleared.');
    }
  }

  function typed() {
    const from = fromLocalInput(fromInput.value);
    const to = fromLocalInput(toInput.value);
    if (from == null && to == null) { set(null, true); return; }
    if (!state.extent) return;
    const range = { from: from ?? state.extent.from, to: to ?? state.extent.to };
    if (range.from > range.to) { caption.textContent = 'From must be before To.'; return; }
    set(range, true);
  }

  function draw() {
    clear(chart);
    const { bins, extent, range, undated } = state;
    chart.setAttribute('aria-disabled', bins.length ? 'false' : 'true');
    if (!bins.length || !extent) {
      caption.textContent = undated ? `${undated} selected item(s) have no time, so the timeline is empty.` : 'Select something to see its timeline.';
      clear(axis);
      fromInput.value = '';
      toInput.value = '';
      return;
    }
    const max = Math.max(1, ...bins.map((bin) => bin.total));
    const barWidth = WIDTH / bins.length;
    bins.forEach((bin, index) => {
      let y = HEIGHT;
      for (const kind of KIND_ORDER) {
        const count = bin.byKind[kind] || 0;
        if (!count) continue;
        const height = (count / max) * (HEIGHT - 6);
        y -= height;
        chart.append(svg('rect', { class: `lm-inv-bar lm-inv-kind-${kind}`, x: index * barWidth + 0.5, y, width: Math.max(1, barWidth - 1), height }));
      }
    });
    if (range) {
      const x1 = Math.max(0, xOf(range.from));
      const x2 = Math.min(WIDTH, xOf(range.to));
      chart.append(svg('rect', { class: 'lm-inv-brush', x: x1, y: 0, width: Math.max(1, x2 - x1), height: HEIGHT }));
      chart.setAttribute('aria-valuetext', `${formatTime(range.from)} to ${formatTime(range.to)}`);
    } else chart.setAttribute('aria-valuetext', 'All times');
    clear(axis).append(h('span', {}, formatTime(extent.from, { withTime: state.step < 864e5 })), h('span', {}, formatTime(extent.to, { withTime: state.step < 864e5 })));
    fromInput.value = toLocalInput(range?.from);
    toInput.value = toLocalInput(range?.to);
    const stepText = state.step >= 864e5 ? `${Math.round(state.step / 864e5)} day` : `${Math.round(state.step / 36e5)} hour`;
    caption.textContent = `Bars are ${stepText} bins of the selection${undated ? `; ${undated} item(s) without a time are hidden while a time filter is on` : ''}. Times are UTC.`;
  }

  chart.addEventListener('pointerdown', (event) => {
    if (!state.bins.length) return;
    chart.setPointerCapture?.(event.pointerId);
    drag = { start: snap(msOf(event.clientX)) };
    event.preventDefault();
  });
  chart.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const at = snap(msOf(event.clientX));
    set({ from: Math.min(drag.start, at), to: Math.max(drag.start, at) + (at === drag.start ? state.step : 0) }, false);
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    if (state.range) set(state.range, true);
  };
  chart.addEventListener('pointerup', end);
  chart.addEventListener('pointercancel', end);
  chart.addEventListener('keydown', (event) => {
    if (!state.bins.length) return;
    if (event.key === 'Escape' && state.range) { event.preventDefault(); event.stopPropagation(); set(null, true); return; }
    const dir = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    event.preventDefault();
    set(nudgeRange(state.range, state.extent, state.step, event.shiftKey ? { grow: dir } : { move: dir }), true);
  });

  return {
    element,
    update({ bins, step, extent, undated }, range) {
      state = { bins, step, extent, range: range ?? null, undated };
      draw();
    },
  };
}
