// The week along the bottom of the first screen: how many reports came in, how serious they were,
// and a handle to go back through them. The handle is a plain range input, so keys, touch and
// screen readers work without extra code. The bars behind it are a picture.
import { timeBins } from './near-model.js';

const NS = 'http://www.w3.org/2000/svg';
const HOUR = 3600000;
const HOURS = 168;
const BINS = 56;
const TALL = 40;
const SWEEP_MS = 14000;
const STACK = ['critical', 'high', 'medium', 'low', 'unknown'];

const shape = (tag, attributes) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};

export const momentText = (ms) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * @param {HTMLElement} box
 * @param {{onMove:(ms:number, settled:boolean)=>void}} options  `settled` is false while the handle is still moving
 */
export function createTimeStrip(box, { onMove }) {
  const make = (tag, className, text = '') => { const node = document.createElement(tag); node.className = className; node.textContent = text; return node; };
  const readout = make('strong', 'strip-when', 'Now');
  const play = make('button', 'strip-play', 'Play the week');
  play.type = 'button';
  const side = make('div', 'strip-side');
  side.append(readout, play);
  const chart = make('div', 'strip-chart');
  const picture = shape('svg', { viewBox: `0 0 ${BINS} ${TALL}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const slider = make('input', 'strip-slider');
  Object.assign(slider, { type: 'range', min: '0', max: String(HOURS), step: '1', value: String(HOURS) });
  slider.setAttribute('aria-label', 'Show reports up to');
  const days = make('div', 'strip-days');
  days.setAttribute('aria-hidden', 'true');
  chart.append(picture, days, slider);
  box.append(side, chart);

  let to = Date.now(), sweep = 0;
  const from = () => to - HOURS * HOUR;
  const moment = () => (Number(slider.value) >= HOURS ? to : from() + Number(slider.value) * HOUR);

  function show(settled) {
    const live = Number(slider.value) >= HOURS;
    readout.textContent = live ? 'Now' : momentText(moment());
    slider.setAttribute('aria-valuetext', live ? 'Now' : momentText(moment()));
    chart.style.setProperty('--at', String(Number(slider.value) / HOURS));
    picture.querySelectorAll('g').forEach((group, index) => group.classList.toggle('is-later', (index * HOURS) / BINS >= Number(slider.value)));
    onMove(moment(), settled);
  }

  function stop() {
    if (!sweep) return;
    cancelAnimationFrame(sweep);
    sweep = 0;
    play.textContent = 'Play the week';
    show(true);
  }

  play.addEventListener('click', () => {
    if (sweep) { stop(); return; }
    const start = Number(slider.value) >= HOURS ? 0 : Number(slider.value), began = performance.now();
    play.textContent = 'Stop';
    const step = (now) => {
      const hour = start + (Math.max(0, now - began) / SWEEP_MS) * HOURS;
      slider.value = String(Math.min(HOURS, hour));
      if (hour >= HOURS) { stop(); return; }
      show(false);
      sweep = requestAnimationFrame(step);
    };
    sweep = requestAnimationFrame(step);
  });
  slider.addEventListener('input', () => { cancelAnimationFrame(sweep); sweep = 0; play.textContent = 'Play the week'; show(false); });
  slider.addEventListener('change', () => show(true));

  return {
    /** Draws the bars for `rows`, with the right-hand edge at `now`. */
    setReports(rows, now) {
      to = now;
      const bins = timeBins(rows, { from: from(), to, bins: BINS });
      const most = Math.max(1, ...bins.map((bin) => bin.total));
      picture.replaceChildren(...bins.map((bin, index) => {
        const group = shape('g', {});
        let top = TALL;
        for (const severity of [...STACK].reverse()) {
          if (!bin[severity]) continue;
          // One serious report among many small ones must still be visible.
          const height = Math.max(severity === 'high' || severity === 'critical' ? 4 : 1, (bin[severity] / most) * (TALL - 6));
          top -= height;
          group.append(shape('rect', { x: index + 0.12, y: top, width: 0.76, height, 'data-severity': severity }));
        }
        return group;
      }));
      const first = new Date(from());
      first.setHours(24, 0, 0, 0);
      days.replaceChildren();
      for (let day = first; day.getTime() < to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
        const part = (day.getTime() - from()) / (HOURS * HOUR);
        const label = make('span', '', part < 0.96 ? day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) : '');
        label.style.left = `${part * 100}%`;
        days.append(label);
      }
      const live = Number(slider.value) >= HOURS;
      picture.querySelectorAll('g').forEach((group, index) => group.classList.toggle('is-later', !live && (index * HOURS) / BINS >= Number(slider.value)));
    },
    moment,
  };
}
