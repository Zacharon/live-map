import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { clearFeedCaches, createHistoryResponse, createNewsResponse } from "../src/api/feeds-response.js";
import { FIRST_WEEK, monthsOf, newsStatus, pastBrief, readHistory, readNews, storyEvent, weekEnd, withNews } from "../src/feeds/live-feeds.js";
import { checkedSources, drawable, headline, missingText, nearSummary, outletCount, sortReports, worldMissing, worldReports } from "../src/ui/near-model.js";
import { profileUrl } from "../src/profiles/profile-model.js";

const NOW = Date.parse("2026-12-24T16:00:00Z");
const OK = { ok: true, status: "healthy", stale: false, count: 3 };
const KYIV = { name: "Kyiv", country: "Ukraine", lat: 50.43, lon: 30.52 };
const story = (extra = {}) => ({
  id: "news:aaaaaaaaaaaaaa", kind: "attack", place: "Kyiv", level: "town", country: null, lat: 50.4333, lon: 30.5167,
  first: "2026-12-23T18:00:00Z", last: "2026-12-24T10:00:00Z", outlets: ["a.example", "b.example", "c.example"],
  reports: [{ title: "World news in brief", url: "https://a.example/1", outlet: "a.example", at: "2026-12-24T10:00:00Z" }, { title: "Drone strike hits Kyiv", url: "https://b.example/2", outlet: "b.example", at: "2026-12-23T18:00:00Z" }], ...extra,
});
const country = story({ id: "news:bbbbbbbbbbbbbb", place: "Ukraine", level: "country", country: "UA", lat: null, lon: null });
const rawNews = (stories = [story(), country], extra = {}) => ({ schema: "live-map-news/1", builtAt: "2026-12-24T15:00:00Z", through: "2026-12-24T15:00:00Z", startedAt: "2026-12-23T15:00:00Z", stories, ...extra });
const rawHistory = (extra = {}) => ({
  schema: "live-map-history/1", month: "2026-11", builtAt: "2026-12-01T00:00:00Z", newsFrom: null,
  quakes: [["us1", Date.parse("2026-11-10T00:00:00Z") / 1000, 38.7, 43.4, 10, 6.1, "34 km ESE of Erciş, Turkey", "reviewed"], ["us2", Date.parse("2026-11-20T00:00:00Z") / 1000, 1, 1, null, 4.6, "", "automatic"]],
  disasters: [{ id: "FL:12", title: "Flood in Croatia", country: "Croatia", lat: 45, lon: 16, from: "2026-11-11T00:00:00Z", to: "2026-11-15T00:00:00Z", level: "Orange", url: "https://www.gdacs.org/report.aspx?x=1" }], news: [], ...extra,
});
const live = (answer) => withNews({ fields: "brief", events: [], sourceStatus: { usgs: OK, eonet: OK, gdacs: OK, "nws-alerts": OK } }, answer, NOW);
const answer = (stories) => ({ available: true, news: readNews(rawNews(stories)) });

test("The reader keeps known fields and drops anything malformed or unsafe", () => {
  const bad = [
    story({ id: "news:<script>" }), story({ kind: "war" }), story({ lat: 95 }), story({ level: "country" }), story({ outlets: [] }), story({ first: "yesterday" }), story({ place: "Ky\u202eiv" }),
    story({ reports: [{ title: "x", url: "javascript:alert(1)", outlet: "a", at: "2026-12-24T10:00:00Z" }] }), null, 7,
  ];
  assert.equal(readNews(rawNews(bad)).stories.length, 0);
  const [one] = readNews(rawNews([story({ secret: 1 })])).stories;
  assert.equal("secret" in one, false);
  for (const wrong of [null, {}, rawNews([], { schema: "x" }), rawNews([], { through: "never" })]) assert.equal(readNews(wrong), null);
  assert.equal(readHistory(rawHistory(), "2026-10"), null, "a file for another month is not this month");
  const month = readHistory(rawHistory({ quakes: [["x", "soon", 1, 1, 1, 5, "", ""]], disasters: [{ id: "FL:12", title: "Flood", lat: 1, lon: 1, from: "2026-11-11T00:00:00Z", url: "https://evil.example/" }] }), "2026-11");
  assert.equal(month.quakes.length, 0);
  assert.equal(month.disasters[0].url, "https://www.gdacs.org/");
});

test("A story is never rated and never called checked", () => {
  const rows = worldReports(live(answer()), { now: NOW });
  const kyiv = rows.find((row) => row.where === "Kyiv");
  assert.equal(kyiv.severity, "unknown");
  assert.equal(kyiv.kind, "attack");
  assert.equal(kyiv.title, "Drone strike hits Kyiv", "the headline that names the place");
  assert.match(kyiv.text, /^Headlines from 3 outlets, found by a program and not checked by us$/);
  assert.equal(outletCount({ source: "a.example", news: { outlets: 1 } }), "a.example");
  assert.equal(outletCount({ news: { outlets: 60 } }), "60 or more outlets", "CAIRN stops counting there");
});

test("A story that names only a country has no mark and no distance", () => {
  const feed = live(answer());
  const rows = worldReports(feed, { now: NOW });
  assert.equal(rows.length, 2);
  assert.deepEqual(drawable(rows).map((row) => row.where), ["Kyiv"]);
  const summary = nearSummary(feed, KYIV, { now: NOW });
  assert.deepEqual(summary.rows.map((row) => row.where), ["Kyiv"]);
  assert.equal(summary.countryNews, 1);
  assert.equal(nearSummary(feed, { ...KYIV, country: "Poland" }, { now: NOW }).countryNews, 0);
});

test("Widely reported news comes after serious reports and before small ones and US warnings", () => {
  const row = (id, extra) => ({ id, at: NOW, severity: "unknown", kind: "x", magnitude: null, ...extra });
  const rows = [row("low", { severity: "low" }), row("one", { news: { outlets: 1 } }), row("flood warning", { severity: "high", kind: "warning" }), row("many", { news: { outlets: 9 } }), row("some", { news: { outlets: 3 } }), row("quake", { severity: "high", kind: "earthquake", magnitude: 6 }), row("medium", { severity: "medium" })];
  assert.deepEqual(sortReports(rows).map((one) => one.id), ["quake", "many", "some", "flood warning", "medium", "one", "low"]);
});

test("The words say whether news was covered, old, unreachable or not published", () => {
  const states = { ok: answer(), old: { available: true, news: readNews(rawNews([], { through: "2026-12-24T02:00:00Z" })) }, down: null, never: { available: false, reason: "not-published" } };
  assert.match(worldMissing(live(states.ok)), /It misses many and gets some wrong/);
  assert.doesNotMatch(worldMissing(live(states.ok)), /Not covered here: war/);
  assert.match(worldMissing(live(states.old)), /last saved list of the news/);
  assert.match(worldMissing(live(states.down)), /^We could not check the news just now/);
  assert.match(worldMissing(live(states.never)), /Not covered here: war, crime/);
  assert.match(missingText(live(states.never), KYIV, "outside"), /local news/);
  assert.equal(newsStatus({ available: false, reason: "unreachable" }).status, "unavailable");
  const say = (feed) => headline(nearSummary(feed, KYIV, { now: NOW }), feed, KYIV, { now: NOW });
  assert.equal(say(live(states.down)).title, "We could not check the news near Kyiv", "silence is not an all clear");
  assert.equal(say(live(states.never)).title, "Nothing reported near Kyiv this week");
  assert.match(headline(nearSummary(live(states.ok), { ...KYIV, lat: 45 }, { now: NOW }), live(states.ok), KYIV, { now: NOW }).detail, /closest report is news from Kyiv/);
});

test("A past week comes from the archive and says what it cannot hold", () => {
  const end = weekEnd("2026-11-12", NOW);
  assert.deepEqual(monthsOf(end), ["2026-11"]);
  assert.deepEqual(monthsOf(weekEnd("2026-11-03", NOW)), ["2026-10", "2026-11"]);
  const month = readHistory(rawHistory(), "2026-11");
  const feed = pastBrief([month], end);
  assert.deepEqual(feed.events.map((event) => event.id), ["usgs:us1", "gdacs:FL:12"], "only that week");
  assert.deepEqual(feed.events.map((event) => event.severity), ["high", "high"], "rated by the same rules as live reports");
  const rows = worldReports(feed, { now: end });
  assert.equal(rows[0].title, "Magnitude 6.1 earthquake");
  const text = worldMissing(feed);
  assert.match(text, /magnitude 4\.5 and up/);
  assert.match(text, /We kept no news then/);
  assert.doesNotMatch(text, /just now|this week/);
  assert.match(worldMissing(pastBrief([month, null], end)), /^Part of this week is missing/);
  const place = { name: "Paris", country: "France", lat: 48.86, lon: 2.35 };
  assert.match(headline(nearSummary(feed, place, { now: end }), feed, place, { now: end }).title, /^Nothing reported near Paris in the week to/);
  assert.match(headline(nearSummary(pastBrief([month, null], end), place, { now: end }), pastBrief([month, null], end), place, { now: end }).title, /^We could not check earthquakes/);
  assert.deepEqual(checkedSources(feed, "past").map((row) => row.state), ["ok", "ok", "off"], "sources that keep no archive are not listed as failing");
  const withStart = pastBrief([readHistory(rawHistory({ newsFrom: "2026-11-10T00:00:00Z", news: [story({ first: "2026-11-11T00:00:00Z", last: "2026-11-11T00:00:00Z" })] }), "2026-11")], end);
  assert.match(worldMissing(withStart), /We kept news only from/);
  assert.equal(withStart.events.at(-1).provider, "news");
});

test("Only a real past day inside the archive counts as a week", () => {
  for (const bad of ["", null, "2026-1-1", "2025-12-31", "2027-01-01", "2026-12-24", "2026-13-40"]) assert.equal(weekEnd(bad, NOW), null, String(bad));
  assert.ok(weekEnd(FIRST_WEEK, NOW));
  assert.equal(profileUrl("event", "usgs:a", "2026-11-12"), "/profile?id=event:usgs:a&week=2026-11-12");
});

const get = (path, init) => new Request(`https://live.test${path}`, init);
const published = (files) => async (url) => { const name = url.split("/").pop(); return name in files ? new Response(JSON.stringify(files[name])) : new Response("no", { status: 404 }); };

test("The routes serve clean files, keep the last good copy and say why there is none", async () => {
  clearFeedCaches();
  const missing = await createNewsResponse(get("/api/news"), { fetchImpl: published({}), now: NOW });
  assert.deepEqual([missing.status, await missing.json()], [200, { available: false, reason: "not-published" }]);
  const files = published({ "news.json": rawNews([story({ secret: 1 })]), "history-2026-11.json": rawHistory() });
  const good = await (await createNewsResponse(get("/api/news"), { fetchImpl: files, now: NOW + 6 * 60000 })).json();
  assert.equal(good.news.stories.length, 1);
  assert.equal("secret" in good.news.stories[0], false);
  const down = async () => { throw new Error("down"); };
  assert.equal((await (await createNewsResponse(get("/api/news"), { fetchImpl: down, now: NOW + 3600000 })).json()).available, true);
  assert.equal((await (await createHistoryResponse(get("/api/history?month=2026-11"), { fetchImpl: files, now: NOW })).json()).history.quakes.length, 2);
  assert.deepEqual(await (await createHistoryResponse(get("/api/history?month=2026-10"), { fetchImpl: down, now: NOW })).json(), { available: false, reason: "unreachable" });
  for (const bad of ["", "?month=2026-1", "?month=2027-01", "?month=../../x"]) assert.equal((await createHistoryResponse(get(`/api/history${bad}`), { fetchImpl: down, now: NOW })).status, 400);
  assert.equal((await createNewsResponse(get("/api/news", { method: "POST" }))).status, 405);
  clearFeedCaches();
});

test("Both hosts serve both routes", async () => {
  const netlify = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
  for (const name of ["news", "history"]) assert.match(netlify, new RegExp(`from = "/api/${name}"\\n {2}to = "/\\.netlify/functions/${name}"`));
  assert.equal((await worker.fetch(get("/api/history?month=no"), {})).status, 400);
});

test("A story as a report links to an outlet, never to GDELT", () => {
  const event = storyEvent(readNews(rawNews([story()])).stories[0]);
  assert.equal(event.sourceUrl, "https://b.example/2");
  assert.equal(event.outlets, 3);
});
