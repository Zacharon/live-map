// METAR and TAF in plain words. Input is the trimmed aviationweather.gov JSON that /api/traffic returns.
// The raw text is always shown next to the words, because the words are a reading aid and not the report.
// Not for flight planning.

const COVER = Object.freeze({
  SKC: 'Sky clear', CLR: 'No clouds detected (automated sensors see to about 12,000 ft)', NCD: 'No cloud detected', NSC: 'No significant cloud',
  CAVOK: 'Ceiling and visibility OK', FEW: 'Few clouds', SCT: 'Scattered clouds', BKN: 'Broken clouds', OVC: 'Overcast', OVX: 'Sky obscured',
});
const INTENSITY = Object.freeze({'-': 'light', '+': 'heavy'});
const DESCRIPTOR = Object.freeze({MI: 'shallow', PR: 'partial', BC: 'patches of', DR: 'low drifting', BL: 'blowing', SH: 'showers of', TS: 'thunderstorm with', FZ: 'freezing'});
const PHENOMENON = Object.freeze({
  DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', IC: 'ice crystals', PL: 'ice pellets', GR: 'hail', GS: 'small hail',
  UP: 'unknown precipitation', BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust', SA: 'sand', HZ: 'haze',
  PY: 'spray', PO: 'dust whirls', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'duststorm',
});
export const FLIGHT_CATEGORY = Object.freeze({
  VFR: 'VFR: visual flight rules conditions', MVFR: 'Marginal VFR', IFR: 'IFR: instrument flight rules conditions', LIFR: 'Low IFR',
});
const CHANGE = Object.freeze({FM: 'From', BECMG: 'Becoming', TEMPO: 'Temporarily', PROB: 'Chance'});

const n = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const utc = (ms) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'Unknown');
const hhmm = (ms) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(11, 16)} UTC` : 'Unknown');
const fahrenheit = (c) => Math.round(c * 9 / 5 + 32);

/** One weather group such as "-SN", "+TSRA" or "VCSH" in words. Unknown codes are kept as written. */
export function weatherWords(group) {
  let rest = String(group || '').trim().toUpperCase();
  if (!rest) return '';
  const parts = [];
  let vicinity = false;
  if (rest[0] === '-' || rest[0] === '+') { parts.push(INTENSITY[rest[0]]); rest = rest.slice(1); }
  if (rest.startsWith('VC')) { vicinity = true; rest = rest.slice(2); }
  while (rest.length >= 2) {
    const code = rest.slice(0, 2);
    const word = DESCRIPTOR[code] || PHENOMENON[code];
    if (!word) return String(group);
    parts.push(word);
    rest = rest.slice(2);
  }
  if (rest) return String(group);
  let words = parts.join(' ').replace(/ with$/, '').replace(/ of$/, '');
  if (vicinity) words = `${words || 'weather'} in the vicinity`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function weatherStringWords(wx) {
  return String(wx || '').trim().split(/\s+/).filter(Boolean).map(weatherWords).join('; ');
}

export function windWords({wdir, wspd, wgst}) {
  const speed = n(wspd);
  if (speed == null) return 'Not reported';
  if (speed === 0) return 'Calm';
  const gust = n(wgst) ? `, gusting ${n(wgst)} kt` : '';
  if (String(wdir).toUpperCase() === 'VRB') return `Variable direction at ${speed} kt${gust}`;
  const dir = n(wdir);
  return dir == null ? `${speed} kt${gust}, direction not reported` : `From ${String(dir).padStart(3, '0')}° at ${speed} kt${gust}`;
}

export function visibilityWords(visib) {
  if (visib == null || visib === '') return 'Not reported';
  const value = String(visib);
  if (value.endsWith('+')) return `${value.slice(0, -1)} statute miles or more`;
  const miles = n(value);
  return miles == null ? value : `${miles} statute mile${miles === 1 ? '' : 's'}`;
}

export function cloudWords(clouds = [], vertVis = null) {
  const list = (Array.isArray(clouds) ? clouds : []).map((c) => {
    const cover = String(c?.cover || '').toUpperCase();
    const label = COVER[cover] || cover || 'Unknown cover';
    const base = n(c?.base);
    return base == null ? label : `${label} at ${base.toLocaleString('en')} ft`;
  });
  if (n(vertVis) != null) list.push(`Vertical visibility ${n(vertVis).toLocaleString('en')} ft`);
  return list.length ? list.join(', ') : null;
}

/** METAR rows: [label, words]. `now` gives the age of the observation. */
export function decodeMetar(metar, now = Date.now()) {
  if (!metar) return null;
  const observedAt = Date.parse(metar.observedAt || '');
  const ageMin = Number.isFinite(observedAt) ? Math.max(0, Math.round((now - observedAt) / 60000)) : null;
  const rows = [['Observed', Number.isFinite(observedAt) ? `${utc(observedAt)}${ageMin == null ? '' : ` (${ageMin} min ago)`}` : 'Time not reported']];
  rows.push(['Wind', windWords(metar)]);
  rows.push(['Visibility', visibilityWords(metar.visib)]);
  const wx = weatherStringWords(metar.wxString);
  if (wx) rows.push(['Weather', wx]);
  // With no layers, AWC still sends the overall cover (CLR, SKC, NCD, CAVOK); it is shown as reported.
  const cover = String(metar.cover || '').toUpperCase();
  rows.push(['Clouds', cloudWords(metar.clouds, metar.vertVis) || (!metar.clouds?.length && COVER[cover] && !['FEW', 'SCT', 'BKN', 'OVC'].includes(cover) ? COVER[cover] : null)
    || (String(metar.rawOb || '').includes('CAVOK') ? COVER.CAVOK : 'Not reported')]);
  const temp = n(metar.temp);
  const dew = n(metar.dewp);
  if (temp != null) rows.push(['Temperature', `${temp} °C (${fahrenheit(temp)} °F)`]);
  if (dew != null) rows.push(['Dew point', `${dew} °C (${fahrenheit(dew)} °F)`]);
  const altim = n(metar.altim);
  if (altim != null) rows.push(['Pressure', `${Math.round(altim * 10) / 10} hPa (${(altim * 0.0295300).toFixed(2)} inHg)`]);
  if (metar.fltCat) rows.push(['Flight category', `${FLIGHT_CATEGORY[metar.fltCat] || metar.fltCat} (as computed by aviationweather.gov)`]);
  return {observedAt: Number.isFinite(observedAt) ? observedAt : null, ageMin, special: metar.metarType === 'SPECI', rows, raw: String(metar.rawOb || '')};
}

/** TAF periods in words. A TAF is a forecast: the panel labels it with issue and valid times. */
export function decodeTaf(taf) {
  if (!taf) return null;
  const issuedAt = Date.parse(taf.issueTime || '');
  const validFrom = Date.parse(taf.validFrom || '');
  const validTo = Date.parse(taf.validTo || '');
  const periods = (taf.fcsts || []).map((f) => {
    const from = Date.parse(f.timeFrom || '');
    const to = Date.parse(f.timeTo || '');
    const change = String(f.fcstChange || '').toUpperCase();
    const prob = n(f.probability);
    let when = `${hhmm(from)} to ${hhmm(to)}`;
    if (change === 'FM') when = `From ${utc(from)}`;
    else if (change === 'BECMG') when = `Becoming, ${hhmm(from)} to ${hhmm(to)}`;
    else if (change === 'TEMPO') when = `Temporarily, ${hhmm(from)} to ${hhmm(to)}`;
    else if (change && CHANGE[change]) when = `${CHANGE[change]}, ${hhmm(from)} to ${hhmm(to)}`;
    if (prob != null) when = `${prob}% chance, ${hhmm(from)} to ${hhmm(to)}`;
    const parts = [];
    if (n(f.wspd) != null) parts.push(`wind ${windWords(f).replace(/^From/, 'from').replace(/^Calm/, 'calm').replace(/^Variable/, 'variable')}`);
    if (f.visib != null && f.visib !== '') parts.push(`visibility ${visibilityWords(f.visib)}`);
    const wx = weatherStringWords(f.wxString);
    if (wx) parts.push(wx.toLowerCase());
    const clouds = cloudWords(f.clouds, f.vertVis);
    if (clouds) parts.push(clouds.toLowerCase());
    return {from: Number.isFinite(from) ? from : null, to: Number.isFinite(to) ? to : null, when, words: parts.length ? parts.join('; ') : 'No change decoded; see the raw text'};
  });
  return {
    issuedAt: Number.isFinite(issuedAt) ? issuedAt : null,
    validFrom: Number.isFinite(validFrom) ? validFrom : null,
    validTo: Number.isFinite(validTo) ? validTo : null,
    heading: `Forecast issued ${utc(issuedAt)}, valid ${utc(validFrom)} to ${utc(validTo)}`,
    periods,
    raw: String(taf.rawTAF || ''),
  };
}
