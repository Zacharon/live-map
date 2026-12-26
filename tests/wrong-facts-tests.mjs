import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { weaknessText } from "../src/agent/brief.js";
import { createCommands } from "../src/agent/commands.js";
import { runAgent } from "../src/agent/loop.js";
import { createBuiltinModel } from "../src/agent/planner.js";
import { roleCommands } from "../src/agent/roles.js";
import { countryForEvent } from "../src/data/countries.js";
import { chokepointById } from "../src/data/strategic-chokepoints.js";
import { normalizeGdeltArticle } from "../src/data/providers/gdelt.js";
import { normalizeSwpcAlert } from "../src/data/providers/swpc.js";
import { buildIncidents } from "../src/events/incident-clustering.js";
import { assessChokepointCondition } from "../src/intelligence/chokepoint-condition.js";
import { createDataClient } from "../src/markets/data-client.js";
import { renderOperatorCommandBar } from "../src/ui/osint-dashboard-v2/operator-command-bar.js";
import { openMethodologyDialog } from "../src/ui/dialogs.js";

const now = Date.UTC(2026, 11, 25, 12);

test("A country is not guessed from two-letter words or from US states", () => {
  const at = (place, country = place.split(",").pop().trim()) => countryForEvent({ place, location: place, country })?.iso3 ?? null;
  assert.equal(at("21 km SE of Pinnacles, CA"), null);
  assert.equal(at("228 km SE of Chiniak, Alaska"), null);
  assert.equal(at("35 km NE of Larsen Bay, Alaska"), null);
  assert.equal(at("33 km NW of Whites City, New Mexico"), null);
  assert.equal(at("Kathmandu in Nepal"), null);
  assert.equal(at("Kathmandu, Nepal"), null, "Nepal is not in the country list, and India must not stand in for it");
  assert.equal(at("Can Tho, Vietnam"), "VNM");
  assert.equal(at("130 km S of Kokopo, Papua New Guinea"), "PNG");
  assert.equal(at("13 km SSW of Santiago Tepextla, Mexico"), "MEX");
  assert.equal(at("16 km N of London, UK"), "GBR");
  assert.equal(at("Dallas, USA"), "USA");
  assert.equal(at("12 km SW of Estacion Coahuila, B.C., MX"), "MEX");
  assert.equal(at("Dallas, US"), "USA");
  assert.equal(countryForEvent({ countryCode: "ca" }).iso3, "CAN");
  assert.equal(countryForEvent({ iso2: "SE" }).iso3, "SWE");
});

test("Reports without a position are not joined by a distance nobody could measure", () => {
  const report = (id, title, extra) => ({ id, title, providerId: "cisa-kev", type: "vulnerability", domain: "technology-cyber", occurredAt: now, geographic: false, lat: null, lon: null, ...extra });
  assert.equal(buildIncidents([report("a", "Microsoft Exchange Server Vulnerability"), report("b", "Fortinet Server Vulnerability")]).length, 2);
  const placed = { geographic: true, lat: 10, lon: 20 };
  assert.equal(buildIncidents([report("a", "Quake", placed), report("b", "Quake", placed)]).length, 1);
});

test("A copy the server marked old stays marked old when it is read again", async () => {
  let calls = 0;
  const client = createDataClient({ now: () => now, fetchJson: async () => { calls++; return { data: { stale: true, rows: [] } }; } });
  assert.equal((await client.load("rates")).state, "stale");
  assert.equal((await client.load("rates")).state, "stale");
  assert.equal(calls, 1);
});

test("Space weather alerts are titled with their headline", () => {
  const message = "Space Weather Message Code: ALTEF3\r\nSerial Number: 3792\r\nIssue Time: 2026 Dec 25 0927 UTC\r\n\r\nCONTINUED ALERT: Electron 2MeV Integral Flux exceeded 1,000pfu\nContinuation of Serial Number: 3791";
  const { event } = normalizeSwpcAlert({ product_id: "EF3A", issue_datetime: "2026-12-25 09:27:22.663", message }, 0, new Date(now));
  assert.equal(event.title, "Space weather: CONTINUED ALERT: Electron 2MeV Integral Flux exceeded 1,000pfu");
});

test("A news lead keeps the time GDELT gave", () => {
  const { event } = normalizeGdeltArticle({ url: "https://news.example/a", title: "A headline", domain: "news.example", seendate: "20261225T093000Z" }, {}, new Date(now));
  assert.equal(new Date(event.startedAt).toISOString(), "2026-12-25T09:30:00.000Z");
});

test("The command bar names the window that is set", () => {
  const bar = (hours) => renderOperatorCommandBar({ events: [], hours });
  assert.match(bar(24), /window 24h/);
  assert.match(bar(72), /window 3d/);
  assert.match(bar(168), /window 7d/);
  assert.match(bar(720), /window 30d/);
});

test("The score dialog lists the blocks in the methodology document", () => {
  const content = { innerHTML: "" };
  openMethodologyDialog({ showModal() {} }, content);
  const blocks = [...readFileSync("docs/CII_V2_METHODOLOGY.md", "utf8").matchAll(/^- (.+), maximum (\d+) points\.$/gm)];
  assert.equal(blocks.length, 4);
  for (const [, name, points] of blocks) assert.ok(content.innerHTML.includes(`<td>${name}</td><td>up to ${points} points</td>`), name);
});

test("The countries page shows no change over time, because no earlier score is stored", () => {
  assert.doesNotMatch(readFileSync("src/countries-app.js", "utf8"), /sevenDayChange|thirtyDayChange/);
});

test("The assistant counts old reports over every match, not over the few it lists", () => {
  const text = weaknessText({ count: 40, quality: { olderThan3Days: 12 }, sources: [] }, [{ id: "a", title: "One", ageHours: 100, sourceUrl: "https://x.test/" }]);
  assert.match(text, /Older than 3 days: 12 \(such as /);
});

test("A notice that the passage is not closed does not close it", () => {
  const suez = chokepointById("suez-canal");
  const status = (title) => {
    const event = {
      id: "notice", title, summary: "", sourceName: "Suez Canal Authority", sourceId: "us-marad-advisories", sourceTier: "tier-1-primary-official", official: true,
      verificationStatus: "primary-confirmed", evidenceKind: "official-notice", claimScope: { chokepointId: suez.id, activity: "transit" }, extra: { restriction: true },
      effectiveStart: new Date(now - 3600000).toISOString(), severity: "critical", domain: "infrastructure", category: "infrastructure", updatedAt: now,
    };
    return assessChokepointCondition(suez, [event], [{ chokepointId: suez.id, eventId: event.id, relationship: "directly-references", confidence: 90 }], { now }).status;
  };
  assert.equal(status("Suez Canal Authority announces canal closure"), "closed");
  for (const title of ["Canal closed to all transit; it will not reopen today", "Port and airport closed", "Canal no longer open, closed until further notice"]) assert.equal(status(title), "closed", title);
  for (const title of ["Speed restriction in the canal, which is not closed", "Restriction in force: road closure near the canal", "Transit restricted. The canal has never been closed", "Transit restricted but the canal isn't closed", "Restriction notice: the canal hasn't been closed"]) {
    assert.notEqual(status(title), "closed", title);
  }
});

test("The assistant tells ports from airports and names the layer it switched on", async () => {
  const layers = [["airports-ourairports", "Airports (large, medium, scheduled)", "Transport"], ["ports-natural-earth", "Seaports (major)", "Transport"], ["power-nuclear", "Nuclear power plants", "Energy"], ["power-coal", "Coal power plants", "Energy"]]
    .map(([id, name, group]) => ({ id, name, group, on: false }));
  const ask = async (task) => {
    const commands = createCommands();
    const on = [];
    commands.register({ name: "layers.list", title: "Layers", description: "List layers", effect: "read", run: () => layers });
    commands.register({ name: "layers.set", title: "Toggle layer", description: "Turn a layer on or off", effect: "view", input: { type: "object", required: ["id", "on"], properties: { id: { type: "string" }, on: { type: "boolean" } } }, run: ({ id }) => { on.push(id); } });
    const outcome = await runAgent({ model: createBuiltinModel(), commands, task, role: "analyst", allow: roleCommands("analyst", commands.list()) });
    assert.equal(outcome.status, "done", task);
    return { on, answer: outcome.answer };
  };
  assert.deepEqual((await ask("show ports")).on, ["ports-natural-earth"]);
  assert.deepEqual((await ask("show airports")).on, ["airports-ourairports"]);
  assert.deepEqual((await ask("show nuclear power plants")).on, ["power-nuclear"]);
  const plants = await ask("show power plants");
  assert.deepEqual(plants.on, ["power-nuclear"]);
  assert.match(plants.answer, /Turned on: Nuclear power plants \(power-nuclear\)/, "says which of the power layers it switched on");
});
