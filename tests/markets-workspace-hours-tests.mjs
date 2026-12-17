import test from "node:test";
import assert from "node:assert/strict";
import { MARKETS, formatCountdown, localDate, marketStatus, sessionsOn, zoneOffset, zonedInstant } from "../src/markets/market-hours.js";
import { CALENDAR_EVENTS, NYSE_EARLY_CLOSES, NYSE_HOLIDAYS, upcomingEvents } from "../src/markets/calendar-data.js";

const market = (mic) => MARKETS.find((m) => m.mic === mic);
const at = (iso) => Date.parse(iso);
const stateOf = (mic, iso) => marketStatus(market(mic), at(iso)).state;
const HOUR = 36e5;

test("zone offsets follow daylight saving in both hemispheres", () => {
  assert.equal(zoneOffset("America/New_York", at("2026-01-15T12:00:00Z")), -5 * HOUR);
  assert.equal(zoneOffset("America/New_York", at("2026-07-15T12:00:00Z")), -4 * HOUR);
  assert.equal(zoneOffset("Europe/London", at("2026-01-15T12:00:00Z")), 0);
  assert.equal(zoneOffset("Europe/London", at("2026-07-15T12:00:00Z")), HOUR);
  assert.equal(zoneOffset("Asia/Tokyo", at("2026-07-15T12:00:00Z")), 9 * HOUR);
  assert.equal(zoneOffset("Australia/Sydney", at("2026-12-16T12:00:00Z")), 11 * HOUR);
  assert.equal(zoneOffset("Australia/Sydney", at("2026-06-16T12:00:00Z")), 10 * HOUR);
});

test("a wall-clock time converts to the right instant on either side of a DST change", () => {
  // US clocks go forward on 2026-03-08 and back on 2026-11-01.
  assert.equal(new Date(zonedInstant("America/New_York", 2026, 3, 6, 9, 30)).toISOString(), "2026-03-06T14:30:00.000Z");
  assert.equal(new Date(zonedInstant("America/New_York", 2026, 3, 9, 9, 30)).toISOString(), "2026-03-09T13:30:00.000Z");
  assert.equal(new Date(zonedInstant("America/New_York", 2026, 10, 30, 9, 30)).toISOString(), "2026-10-30T13:30:00.000Z");
  assert.equal(new Date(zonedInstant("America/New_York", 2026, 11, 2, 9, 30)).toISOString(), "2026-11-02T14:30:00.000Z");
  assert.equal(new Date(zonedInstant("Australia/Sydney", 2026, 12, 16, 10, 0)).toISOString(), "2026-12-15T23:00:00.000Z");
});

test("NYSE opens at 14:30Z in winter and 13:30Z in summer", () => {
  assert.equal(stateOf("XNYS", "2026-12-16T14:29:00Z"), "closed");
  assert.equal(stateOf("XNYS", "2026-12-16T14:30:00Z"), "open");
  assert.equal(stateOf("XNYS", "2026-12-16T20:59:00Z"), "open");
  assert.equal(stateOf("XNYS", "2026-12-16T21:00:00Z"), "closed");
  assert.equal(stateOf("XNYS", "2026-07-15T13:29:00Z"), "closed");
  assert.equal(stateOf("XNYS", "2026-07-15T13:30:00Z"), "open");
  assert.equal(stateOf("XNYS", "2026-07-15T20:00:00Z"), "closed");
});

test("the weeks when New York and London are on different offsets", () => {
  // 2026-03-16: New York is on EDT since Mar 8, London is still on GMT until Mar 29.
  assert.equal(stateOf("XNYS", "2026-03-16T13:30:00Z"), "open");
  assert.equal(stateOf("XLON", "2026-03-16T07:59:00Z"), "closed");
  assert.equal(stateOf("XLON", "2026-03-16T08:00:00Z"), "open");
  // 2026-03-30: both on summer time, so London opens an hour earlier in UTC.
  assert.equal(stateOf("XLON", "2026-03-30T06:59:00Z"), "closed");
  assert.equal(stateOf("XLON", "2026-03-30T07:00:00Z"), "open");
  assert.equal(stateOf("XLON", "2026-03-30T15:29:00Z"), "open");
  assert.equal(stateOf("XLON", "2026-03-30T15:30:00Z"), "closed");
  // Frankfurt follows CET/CEST.
  assert.equal(stateOf("XETR", "2026-01-12T08:00:00Z"), "open");
  assert.equal(stateOf("XETR", "2026-07-13T06:59:00Z"), "closed");
  assert.equal(stateOf("XETR", "2026-07-13T07:00:00Z"), "open");
});

test("Tokyo and Hong Kong lunch breaks, no DST", () => {
  assert.equal(stateOf("XTKS", "2026-12-16T00:00:00Z"), "open");
  assert.equal(stateOf("XTKS", "2026-12-16T02:30:00Z"), "break");
  assert.equal(stateOf("XTKS", "2026-12-16T03:30:00Z"), "open");
  assert.equal(stateOf("XTKS", "2026-12-16T06:30:00Z"), "closed");
  assert.equal(stateOf("XHKG", "2026-12-16T04:30:00Z"), "break");
  assert.equal(marketStatus(market("XTKS"), at("2026-12-16T02:30:00Z")).changesTo, "opens");
});

test("Sydney opens the previous UTC evening in summer", () => {
  assert.equal(stateOf("XASX", "2026-12-15T22:59:00Z"), "closed");
  assert.equal(stateOf("XASX", "2026-12-15T23:00:00Z"), "open");
  assert.equal(stateOf("XASX", "2026-06-15T23:59:00Z"), "closed");
  assert.equal(stateOf("XASX", "2026-06-16T00:00:00Z"), "open");
});

test("weekends and NYSE holidays are closed, with the reason", () => {
  const saturday = marketStatus(market("XNYS"), at("2026-12-19T15:00:00Z"));
  assert.equal(saturday.state, "weekend");
  assert.equal(new Date(saturday.changesAt).toISOString(), "2026-12-21T14:30:00.000Z", "next open is Monday");
  const christmas = marketStatus(market("XNYS"), at("2026-12-25T15:00:00Z"));
  assert.equal(christmas.state, "holiday");
  assert.equal(christmas.reason, "Christmas Day");
  assert.equal(new Date(christmas.changesAt).toISOString(), "2026-12-28T14:30:00.000Z");
  assert.equal(stateOf("XNAS", "2026-11-26T15:00:00Z"), "holiday", "Nasdaq follows the NYSE calendar");
  assert.equal(stateOf("XNYS", "2026-04-03T15:00:00Z"), "holiday", "Good Friday");
});

test("early closes end at 13:00 New York time", () => {
  assert.equal(stateOf("XNYS", "2026-11-27T17:59:00Z"), "open");
  const closed = marketStatus(market("XNYS"), at("2026-11-27T18:00:00Z"));
  assert.equal(closed.state, "closed");
  const open = marketStatus(market("XNYS"), at("2026-11-27T17:00:00Z"));
  assert.equal(open.early, true);
  assert.equal(new Date(open.changesAt).toISOString(), "2026-11-27T18:00:00.000Z");
  assert.equal(stateOf("XNYS", "2026-12-24T18:00:00Z"), "closed");
});

test("holidays are unknown for other exchanges and for dates outside the calendar", () => {
  assert.equal(marketStatus(market("XLON"), at("2026-12-25T10:00:00Z")).holidayKnown, false);
  // London's holiday list is not loaded, so regular hours say open. The widget labels that as "regular hours".
  assert.equal(marketStatus(market("XLON"), at("2026-12-25T10:00:00Z")).state, "open");
});

test("a date beyond the holiday calendar is flagged unknown", () => {
  assert.equal(marketStatus(market("XNYS"), at("2028-03-14T15:00:00Z")).holidayKnown, false);
  assert.equal(marketStatus(market("XNYS"), at("2026-12-16T15:00:00Z")).holidayKnown, true);
});

test("local date uses the exchange's own day", () => {
  assert.equal(localDate("Asia/Tokyo", at("2026-12-16T20:00:00Z")), "2026-12-17");
  assert.equal(localDate("America/New_York", at("2026-12-17T03:00:00Z")), "2026-12-16");
});

test("sessionsOn lists no sessions on weekends or holidays", () => {
  assert.equal(sessionsOn(market("XNYS"), "2026-12-20").sessions.length, 0);
  assert.equal(sessionsOn(market("XNYS"), "2026-12-25").sessions.length, 0);
  assert.equal(sessionsOn(market("XTKS"), "2026-12-16").sessions.length, 2);
});

test("countdown text", () => {
  assert.equal(formatCountdown(5 * 60e3), "5 min");
  assert.equal(formatCountdown(65 * 60e3), "1 h 05 min");
  assert.equal(formatCountdown(72 * HOUR), "3 days");
  assert.equal(formatCountdown(null), "unknown");
  assert.equal(formatCountdown(-1), "unknown");
});

test("calendar: sorted, upcoming only, and honest when the copy runs out", () => {
  const dates = CALENDAR_EVENTS.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort());
  const { list, coverageEnds } = upcomingEvents("2026-12-16", { limit: 3 });
  assert.equal(list.length, 3);
  assert.ok(list.every((e) => e.date >= "2026-12-16"));
  assert.equal(list[0].title, "ECB monetary policy meeting, press conference");
  assert.equal(coverageEnds, false);
  const after = upcomingEvents("2030-01-01");
  assert.equal(after.list.length, 0);
  assert.equal(after.coverageEnds, true);
  assert.ok(CALENDAR_EVENTS.every((e) => /^\d{4}-\d\d-\d\d$/.test(e.date) && e.title && e.source));
});

test("holiday data is internally consistent", () => {
  for (const date of Object.keys(NYSE_HOLIDAYS)) {
    const day = new Date(date + "T12:00:00Z").getUTCDay();
    assert.ok(day >= 1 && day <= 5, date + " is a weekday");
  }
  for (const date of Object.keys(NYSE_EARLY_CLOSES)) assert.ok(!NYSE_HOLIDAYS[date], date + " cannot be both");
});
