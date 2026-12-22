import { ECB_SNAPSHOT } from '../dashboards/ecb-reference-rates.js';
import { GAP_MS, speedInKnots } from '../moving-objects/contact-history.js';

function rate(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function rateCards(snapshot = ECB_SNAPSHOT) {
  const { currencies, rows } = snapshot;
  if (!rows.length) return [];
  return currencies.map((currency, index) => {
    const prices = rows.map(row => rate(row[index + 1]));
    const last = prices.at(-1);
    const previous = prices.at(-2);
    return {
      currency, prices, date:rows.at(-1)[0], priorDate:rows.at(-2)?.[0],
      display:last ? rows.at(-1)[index + 1] : 'Unavailable',
      change:last && previous ? (last / previous - 1) * 100 : null,
    };
  });
}

export function periodChanges(prices, periods = [1,5,20,60]) {
  const last = prices.at(-1);
  return periods.map(period=>{
    const prior = prices.at(-1-period);
    if (!Number.isFinite(last) || !Number.isFinite(prior) || prior <= 0 || last <= 0) return null;
    return (last/prior - 1)*100;
  });
}

export function rateMatches(query, cards) {
  const text = query.toUpperCase().replaceAll(/[ /]/gu, '');
  if (text.length < 2) return [];
  return cards.filter(({currency}) => ('EUR' + currency).includes(text)).map(({currency,date}) => ({
    type:'Markets', label:'EUR/' + currency, description:'ECB reference · ' + date,
    payload:{action:'rate', currency},
  }));
}

// The chart describes the loaded collection, before the user's time filter.
// Each bin ends at a selectable UTC time, including the last occurrence.
export function activity(events, bins = 60) {
  const times = events.map(event => event.occurredAt).filter(Number.isFinite);
  if (!times.length) return null;
  const start = times.reduce((a,b) => Math.min(a,b));
  const end = times.reduce((a,b) => Math.max(a,b));
  const count = start === end ? 1 : bins;
  const values = Array(count).fill(0);
  for (const time of times) {
    const index = Math.ceil((time-start) / (end-start || 1) * count) - 1;
    values[Math.max(0,index)]++;
  }
  return {
    values, start, end, undated:events.length - times.length,
    stops:values.map((_,i) => start + Math.round((i+1) * (end-start) / count)),
  };
}

// The window ends at the newest report that has already happened. A notice
// scheduled for next month must not push every real report off the chart.
export function timelineOverview(events, hours, now = Date.now()) {
  const past = events.filter(item => !Number.isFinite(item.occurredAt) || item.occurredAt <= now);
  const end = past.map(item => item.occurredAt).filter(Number.isFinite).reduce((value,time) => Math.max(value,time), -Infinity);
  return activity(past.filter(item => !Number.isFinite(item.occurredAt) || item.occurredAt >= end - hours*3600000));
}

// Share the same segment breaks across accessible chart labels and SVG lines.
// Isolated observations remain points. Never interpolate a reporting gap.
export function plot(points, maxGap = Infinity) {
  const present = points.filter(point => Number.isFinite(point.value) && Number.isFinite(point.time));
  if (!present.length) return null;
  const values = present.map(point => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const start = points[0].time;
  const end = points.at(-1).time;
  const runs = [];
  let previous = null;
  for (const point of points) {
    if (!Number.isFinite(point.value) || !Number.isFinite(point.time)) {
      previous = null;
      continue;
    }
    if (!previous || point.time - previous.time > maxGap) runs.push([]);
    const x = end === start ? 50 : 100 * (point.time-start) / (end-start);
    const y = max === min ? 15 : 27 - 24 * (point.value-min) / (max-min);
    runs.at(-1).push([Number(x.toFixed(2)), Number(y.toFixed(2))]);
    previous = point;
  }
  return {min, max, runs};
}

export function contactPlots(contact) {
  const samples = contact.observedTrack || [];
  const chart = pick => plot(samples.map(sample => ({time:sample.observedAt,value:pick(sample)})), GAP_MS);
  return [
    ['Speed','kn',chart(sample => speedInKnots({...contact,speed:sample.speed}))],
    ['Altitude','m',contact.objectType === 'aircraft' ? chart(sample => sample.altitude) : null],
  ].filter(([, , graph]) => graph);
}
