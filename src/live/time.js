// Time helpers. Several portals publish local wall-clock time with no zone. Reading that as UTC would
// make a call look hours old or in the future, so each feed names its zone and it is converted here.

function zoneOffsetMinutes(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

// "2026-12-16T11:04:00.000", "2026-12-16 11:04:00" or "Dec 16 2026 11:40AM" in timeZone -> ISO UTC string, or null.
export function localToIso(value, timeZone) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim().replace(/^"|"$/g, '');
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(text)) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  let parts;
  if (match) parts = match.slice(1, 7).map((part) => Number(part || 0));
  else {
    match = text.match(/^([A-Za-z]{3}) (\d{1,2}) (\d{4})\s+(\d{1,2}):(\d{2})\s?([AP]M)$/i);
    if (!match) return null;
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(match[1].toLowerCase());
    if (month < 0) return null;
    let hour = Number(match[4]) % 12;
    if (match[6].toUpperCase() === 'PM') hour += 12;
    parts = [Number(match[3]), month + 1, Number(match[2]), hour, Number(match[5]), 0];
  }
  const [year, month, day, hour, minute, second] = parts;
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = zoneOffsetMinutes(guess, timeZone);
  let ms = guess - offset * 60000;
  const corrected = zoneOffsetMinutes(ms, timeZone);
  if (corrected !== offset) { offset = corrected; ms = guess - offset * 60000; }
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function ageMinutes(iso, now = Date.now()) {
  const ms = Date.parse(iso || '');
  return Number.isFinite(ms) ? Math.max(0, Math.round((now - ms) / 60000)) : null;
}

export function ageLabel(iso, now = Date.now()) {
  const minutes = ageMinutes(iso, now);
  if (minutes === null) return 'time not given';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60 ? `${minutes % 60} min ` : ''}ago`.replace('  ', ' ');
  return `${Math.floor(hours / 24)} d ago`;
}
