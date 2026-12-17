// Exchange sessions in each exchange's own time zone, so daylight saving moves them correctly.
// Holidays are only known for exchanges listed in HOLIDAYS (NYSE and Nasdaq here, from the NYSE
// calendar). For every other exchange the status uses regular hours only and says so.
import { HOLIDAY_COVERAGE, NYSE_EARLY_CLOSES, NYSE_HOLIDAYS } from "./calendar-data.js";

// sessions: local "HH:MM" pairs. `verified` is true only where the hours were read from the exchange this session.
export const MARKETS = [
  { mic: "XNYS", name: "New York Stock Exchange", zone: "America/New_York", sessions: [["09:30", "16:00"]], verified: true },
  { mic: "XNAS", name: "Nasdaq", zone: "America/New_York", sessions: [["09:30", "16:00"]], verified: false, holidaysFrom: "XNYS" },
  { mic: "XTSE", name: "Toronto Stock Exchange", zone: "America/Toronto", sessions: [["09:30", "16:00"]], verified: false },
  { mic: "XLON", name: "London Stock Exchange", zone: "Europe/London", sessions: [["08:00", "16:30"]], verified: false },
  { mic: "XETR", name: "Xetra (Frankfurt)", zone: "Europe/Berlin", sessions: [["09:00", "17:30"]], verified: false },
  { mic: "XPAR", name: "Euronext Paris", zone: "Europe/Paris", sessions: [["09:00", "17:30"]], verified: false },
  { mic: "XTKS", name: "Tokyo Stock Exchange", zone: "Asia/Tokyo", sessions: [["09:00", "11:30"], ["12:30", "15:30"]], verified: false },
  { mic: "XHKG", name: "Hong Kong Exchanges", zone: "Asia/Hong_Kong", sessions: [["09:30", "12:00"], ["13:00", "16:00"]], verified: false },
  { mic: "XSHG", name: "Shanghai Stock Exchange", zone: "Asia/Shanghai", sessions: [["09:30", "11:30"], ["13:00", "15:00"]], verified: false },
  { mic: "XASX", name: "Australian Securities Exchange", zone: "Australia/Sydney", sessions: [["10:00", "16:00"]], verified: false },
];

const formatters = new Map();
function partsIn(zone, instant) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }));
  }
  const out = {};
  for (const part of formatters.get(zone).formatToParts(new Date(instant))) if (part.type !== "literal") out[part.type] = Number(part.value);
  return out;
}

/** Milliseconds the zone is ahead of UTC at an instant. */
export function zoneOffset(zone, instant) {
  const p = partsIn(zone, Math.floor(instant / 1000) * 1000);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a wall-clock time in a zone. */
export function zonedInstant(zone, year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let instant = guess - zoneOffset(zone, guess);
  instant = guess - zoneOffset(zone, instant);
  return instant;
}

export function localDate(zone, instant) {
  const p = partsIn(zone, instant);
  return p.year + "-" + String(p.month).padStart(2, "0") + "-" + String(p.day).padStart(2, "0");
}
const clock = (zone, instant) => { const p = partsIn(zone, instant); return String(p.hour).padStart(2, "0") + ":" + String(p.minute).padStart(2, "0"); };

const holidaySets = { XNYS: { holidays: NYSE_HOLIDAYS, early: NYSE_EARLY_CLOSES } };

function holidayInfo(market, date) {
  const key = market.holidaysFrom || market.mic;
  const set = holidaySets[key];
  const coverage = HOLIDAY_COVERAGE[key];
  if (!set || !coverage) return { known: false };
  if (date < coverage.from || date > coverage.to) return { known: false, outOfRange: true };
  return { known: true, holiday: set.holidays[date] ?? null, early: set.early[date] ?? null };
}

/** Sessions that start on a local calendar day: [{open, close, early}] as UTC instants. */
export function sessionsOn(market, date) {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const info = holidayInfo(market, date);
  if (weekday === 0 || weekday === 6 || info.holiday) return { sessions: [], weekend: weekday === 0 || weekday === 6, holiday: info.holiday ?? null, info };
  const sessions = market.sessions.map(([open, close], index, all) => {
    const closeAt = info.early && index === all.length - 1 ? info.early : close;
    const [oh, om] = open.split(":").map(Number), [ch, cm] = closeAt.split(":").map(Number);
    return { open: zonedInstant(market.zone, y, m, d, oh, om), close: zonedInstant(market.zone, y, m, d, ch, cm), early: Boolean(info.early && index === all.length - 1) };
  });
  return { sessions, holiday: null, info };
}

/** Status of one exchange at `now` (ms). */
export function marketStatus(market, now = Date.now()) {
  const holidayKnown = holidayInfo(market, localDate(market.zone, now)).known;
  const upcoming = [];
  let today = null;
  for (let offset = -1; offset <= 10; offset += 1) {
    const date = localDate(market.zone, now + offset * 864e5);
    const day = sessionsOn(market, date);
    if (offset === 0) today = { date, ...day };
    for (const session of day.sessions) upcoming.push({ ...session, date });
  }
  upcoming.sort((a, b) => a.open - b.open);
  const current = upcoming.find((s) => now >= s.open && now < s.close);
  const next = upcoming.find((s) => s.open > now);
  const base = { mic: market.mic, name: market.name, zone: market.zone, localTime: clock(market.zone, now), localDate: today.date, holidayKnown, hoursVerified: market.verified };
  if (current) return { ...base, state: "open", changesAt: current.close, changesTo: "closes", early: current.early };
  const reason = today.holiday ? today.holiday : today.weekend ? "weekend" : null;
  const state = today.holiday ? "holiday" : today.weekend ? "weekend" : upcoming.some((s) => s.date === today.date && s.open < now && s.close <= now) &&
    upcoming.some((s) => s.date === today.date && s.open > now) ? "break" : "closed";
  return { ...base, state, reason, changesAt: next ? next.open : null, changesTo: "opens" };
}

export function formatCountdown(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "unknown";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours < 48) return hours + " h " + String(rest).padStart(2, "0") + " min";
  return Math.round(hours / 24) + " days";
}
