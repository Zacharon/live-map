// DOM helpers shared by the motion and annotate panels.
import {clear, download, h} from '../alerts/dom.js';

export {clear, download, h};

export function readFileText(file, maxBytes) {
  if (!file) return Promise.reject(new Error('No file chosen'));
  if (file.size > maxBytes) return Promise.reject(new Error(`File is larger than ${Math.round(maxBytes / 1024)} KB`));
  return file.text();
}

export function prefersReducedMotion() {
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function fmtTime(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Unknown';
}

/** Tab strip with arrow-key navigation. Returns {select(id)}. */
export function tabs(container, items, onSelect) {
  const list = h('div', {class: 'lm-tabs', role: 'tablist'});
  const buttons = items.map(({id, label}, i) => h('button', {
    type: 'button', role: 'tab', id: `${container.id || 'lm'}-tab-${id}`, 'aria-selected': i === 0 ? 'true' : 'false', tabindex: i === 0 ? '0' : '-1',
    'data-tab': id, onclick: () => select(id),
    onkeydown: (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
      select(next.dataset.tab);
    },
  }, label));
  list.append(...buttons);
  container.prepend(list);
  function select(id) {
    for (const b of buttons) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    }
    onSelect(id);
  }
  return {select};
}
