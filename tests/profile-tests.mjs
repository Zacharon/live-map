import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearCountryPackCache, createCountryPackResponse, PACK_URL } from "../src/api/country-pack-response.js";
import { countryAt, frameOf, middleOf, readShapes } from "../src/profiles/locate.js";
import { readPack } from "../src/profiles/pack.js";
import { around, conflict, countryCode, figures, figureText, gaps, leadership, profileUrl, readId, reportsIn, searchPack, sidesText } from "../src/profiles/profile-model.js";
import { summarise } from "../scripts/build-conflict-summary.mjs";
import { STRICT_CSP } from "../src/security-headers.js";
import worker from "../src/worker.js";

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const raw = read("data/profiles/pack.json");
const pack = readPack(raw);
const shapes = readShapes(read("data/overlays/countries.json"));
const NOW = Date.parse("2026-12-23T12:00:00Z");
/** The shipped pack with one country and one person changed, so the reader sees a real file. */
const edited = (edit) => { const copy = structuredClone(raw); edit(copy); return readPack(copy); };

test("The shipped pack is complete and names nobody without an office", () => {
  assert.ok(Object.keys(pack.countries).length >= 230);
  assert.equal(pack.organisations.Q1065.members.length, 193);
  assert.equal(pack.organisations.Q458.members.length, 27);
  for (const [id, person] of Object.entries(pack.people)) {
    for (const office of person.offices) assert.ok(pack.countries[office.country].offices.some((one) => one.person === id), `${person.name} is not on the page of ${office.country}`);
  }
  for (const [code, country] of Object.entries(pack.countries)) {
    // A name means two sources agree, so the second one has to be there to open.
    for (const office of country.offices) assert.ok((office.listed ? pack.countries[office.listed] : country).leaders?.url, `${code} names a leader without a second source`);
    for (const role of ["state", "government"]) assert.ok(!(country.unsure.includes(role) && country.offices.some((one) => one.role === role)), `${code} both names and doubts ${role}`);
  }
});

test("Reading a pack keeps known fields only", () => {
  const [person] = Object.keys(raw.people);
  const clean = edited((copy) => {
    copy.countries.SD.secret = "x";
    copy.people[person].born = "1960-01-01";
    copy.countries.SD.wikipedia = "https://evil.example/Sudan";
    copy.countries.SD.name = "Sudan<img>";
    copy.countries.TD.wikipedia = "javascript:alert(1)";
    copy.countries.TD.facts.population.push(["2025", "many"]);
  });
  assert.equal(clean.countries.SD, undefined, "a country with markup in its name is dropped");
  assert.equal(clean.countries.TD.wikipedia, null);
  assert.ok(clean.countries.TD.facts.population.every(([year, value]) => Number.isInteger(year) && Number.isFinite(value)));
  assert.equal("born" in clean.people[person], false);
  assert.equal(readPack({ ...raw, schema: "other/1" }), null);
  assert.equal(readPack({ ...raw, countries: { SD: raw.countries.SD } }), null, "a stub is not a pack");
  assert.equal(readPack(null), null);
});

test("Points land in the right country, and the sea stays the sea", () => {
  const at = (lat, lon) => countryAt(shapes, { lat, lon });
  assert.deepEqual([at(15.5, 32.5), at(48.86, 2.35), at(59.9, 10.75), at(25, 121.5), at(0, -30)], ["SD", "FR", "NO", "TW", null]);
  assert.equal(at(-29.5, 28.2), "LS", "Lesotho is a hole in South Africa");
  assert.ok(frameOf(shapes, ["RU"]).reach > frameOf(shapes, ["BE"]).reach * 10);
  assert.equal(frameOf(shapes, ["ZZ"]), null);
  const nato = middleOf(shapes, pack.organisations.Q7184.members);
  assert.ok(nato.lon > -40 && nato.lon < 40, `NATO is centred at ${nato.lon}`);
});

test("Every address is read, and names from the town list find their country", () => {
  assert.deepEqual(readId("country:SD"), { type: "country", id: "SD" });
  assert.deepEqual(readId("event:usgs:us7000abcd"), { type: "event", id: "usgs:us7000abcd" });
  for (const bad of [null, "", "SD", "country:", "town:Paris", `event:${"x".repeat(300)}`]) assert.equal(readId(bad), null);
  assert.equal(new URL(profileUrl("event", "a b&c"), "https://x.test").searchParams.get("id"), "event:a b&c");
  assert.equal(countryCode("sd", pack, shapes), "SD");
  const towns = new Set(read("vendor/natural-earth/places.json").map((row) => row[3]).filter(Boolean));
  const lost = [...towns].filter((name) => !countryCode(name, pack, shapes));
  assert.deepEqual(lost, [], "every country in the town list has a page");
});

test("Reports are split into inside, just offshore and elsewhere", () => {
  const rows = [{ id: "a", lat: 39.5, lon: -8 }, { id: "b", lat: 39.5, lon: -10.4 }, { id: "c", lat: 38.7, lon: -20 }, { id: "d", lat: 40.4, lon: -3.7 }];
  const { inside, coast } = reportsIn(rows, shapes, ["PT"]);
  assert.deepEqual(inside.map((row) => row.id), ["a"]);
  assert.deepEqual(coast.map((row) => row.id), ["b"]);
  assert.ok(coast[0].distanceKm > 50 && coast[0].distanceKm < 150);
  assert.deepEqual(reportsIn(rows, shapes, ["PT", "ES"]).inside.map((row) => [row.id, row.country]), [["a", "PT"], ["d", "ES"]]);
  assert.deepEqual(around(rows, rows[0]).map((row) => row.id), ["b", "d"]);
});

test("Figures read like a person would say them", () => {
  assert.equal(figureText(51_662_000, { unit: "people" }), "51.7 million");
  assert.equal(figureText(999_990, { unit: "people" }), "1 million");
  assert.equal(figureText(725_000_000_000, { unit: "US dollars" }), "$725 billion");
  assert.equal(figureText(4321, { unit: "people" }), "4,321");
  assert.equal(figureText(138.8, { unit: "percent", decimals: 1 }), "138.8%");
  const [one] = figures({ facts: { population: [[2014, 100], [2025, 100]] } }, { population: { label: "Population", unit: "people", decimals: 0 } });
  assert.deepEqual([one.value, one.year, one.before], ["100", 2025, "Same in 2014"]);
});

test("Nobody is named where the sources differ, and the page says so", () => {
  const people = { Q1: { name: "Ada Example" } };
  const office = (role) => ({ role, title: "President", person: "Q1", since: "2020-01-01" });
  const both = leadership({ offices: [office("state"), office("government")], unsure: [] }, { people });
  assert.deepEqual([both.people.length, both.people[0].roles, both.unsure], [1, "Head of state and head of government", ""]);
  assert.match(leadership({ offices: [office("state")], unsure: ["government"] }, { people }).unsure, /^The head of government is not named here: our two sources do not give the same person/);
  assert.match(leadership({ offices: [], unsure: ["state", "government"] }, { people }).unsure, /^The head of state and the head of government are not named here/);
});

test("The conflict summary adds up UCDP's own numbers", () => {
  const file = {
    id: "x", dateFrom: "2026-01-01", asOf: "2026-03-06", license: { name: "CC BY 4.0" }, attribution: "UCDP", source: { url: "https://ucdp.uu.se/" },
    fields: ["id", "date", "low", "best", "high", "dyad", "country"], countries: ["Sudan", "DR Congo (Zaire)"], dyads: [["A - B", "A", "B"], ["XXX369 - Civilians", "XXX369", "Civilians"]],
    rows: [[0, 0, "1", "2026-01-05", 1, 2, 4, 0, 0], [0, 0, "2", "2026-02-05", 3, 5, 9, 1, 0], [0, 0, "3", "2026-03-02", 7, 7, 7, 0, 0], [0, 0, "4", "2026-02-01", 1, 1, 1, 0, 1]],
  };
  const summary = summarise([file], pack.countries);
  assert.deepEqual(summary.months, ["2026-01", "2026-02"], "the unfinished month is left out");
  assert.deepEqual(summary.countries.SD, { events: [1, 1], deaths: [2, 5], low: 4, high: 13, sides: [["XXX369 - Civilians", 5], ["A - B", 2]] });
  const page = conflict("SD", summary);
  assert.deepEqual([page.total, page.worst.deaths, page.sides.map((side) => side.text)], [7, 5, ["A against B"]], "a placeholder code is not shown as a name");
  assert.equal(conflict("CH", summary), null);
  assert.throws(() => summarise([{ ...file, countries: ["Atlantis", "Atlantis"] }], pack.countries), /no country code for Atlantis/);
  assert.equal(sidesText("Government of Russia (Soviet Union) - Government of Ukraine"), "The government of Russia against the government of Ukraine");
  assert.equal(sidesText("IS - Civilians"), "IS against civilians");
});

test("The shipped conflict summary matches the shipped UCDP files", () => {
  const files = ["located", "approximate"].map((part) => read(`data/overlays/conflict/ucdp-candidate-${part}.json`));
  assert.deepEqual(read("data/profiles/conflict.json"), JSON.parse(JSON.stringify(summarise(files, raw.countries))));
});

test("Search finds names without accents, whole names first", () => {
  assert.equal(searchPack(pack, "sudan")[0].id, "SD");
  assert.ok(searchPack(pack, "sudan").some((one) => one.id === "SS"));
  assert.equal(searchPack(pack, "nato")[0].type, "org");
  assert.equal(searchPack(pack, "cote d")[0]?.id ?? searchPack(pack, "ivory")[0].id, "CI");
  assert.deepEqual(searchPack(pack, "x"), []);
});

test("What is missing never sounds like all clear", () => {
  assert.match(gaps(null, true), /did not load/);
  const ok = { ok: true, stale: false };
  assert.equal(gaps({ sourceStatus: { usgs: ok, eonet: ok, gdacs: ok } }, false), "No live source here covers war, politics, crime or local news.");
  assert.match(gaps({ sourceStatus: { usgs: { ok: false }, eonet: ok } }, false), /^We could not check earthquakes or floods/);
});

// ---- The route ----

const body = JSON.stringify(raw);
const get = () => new Request("https://live.test/api/country-pack");

test("The route follows GitHub to its file host, checks the pack and keeps it for hours", async () => {
  clearCountryPackCache();
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return url === PACK_URL ? new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/f" } }) : new Response(body);
  };
  const [first] = await Promise.all([createCountryPackResponse(get(), { fetchImpl, now: NOW }), createCountryPackResponse(get(), { fetchImpl, now: NOW })]);
  const answer = await first.json();
  assert.equal(answer.available, true);
  assert.deepEqual(answer.pack, JSON.parse(JSON.stringify(pack)));
  assert.match(first.headers.get("cache-control"), /s-maxage=21600/);
  await createCountryPackResponse(get(), { fetchImpl, now: NOW + 3600000 });
  assert.equal(asked.length, 2, "one read, two hops");
  // GitHub fails later: the last good pack stays.
  const later = await createCountryPackResponse(get(), { fetchImpl: async () => { throw new Error("down"); }, now: NOW + 7 * 3600000 });
  assert.equal((await later.json()).available, true);
});

test("The route says so when there is no usable pack", async () => {
  const answers = {
    "not published": async () => new Response("no", { status: 404 }),
    "sent elsewhere": async () => new Response(null, { status: 302, headers: { location: "https://evil.example/f" } }),
    "not JSON": async () => new Response("<html>"),
    "wrong shape": async () => new Response("{}"),
    "too large": async () => new Response("x".repeat(2_000_001)),
    unreachable: async () => { throw new Error("offline"); },
  };
  for (const [name, fetchImpl] of Object.entries(answers)) {
    clearCountryPackCache();
    const response = await createCountryPackResponse(get(), { fetchImpl, now: NOW });
    assert.deepEqual([response.status, await response.json()], [200, { available: false }], name);
  }
  clearCountryPackCache();
  assert.equal((await createCountryPackResponse(new Request("https://live.test/api/country-pack", { method: "POST" }))).status, 405);
});

test("Both hosts serve the page and the route with the same policy", async () => {
  const netlify = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
  for (const path of ["/profile", "/profile.html"]) assert.ok(netlify.includes(`for = "${path}"\n  [headers.values]\n    Content-Security-Policy = "${STRICT_CSP}"`), path);
  assert.match(netlify, /from = "\/profile"\n {2}to = "\/profile\.html"/);
  assert.match(netlify, /from = "\/api\/country-pack"\n {2}to = "\/\.netlify\/functions\/country-pack"/);
  const first = JSON.parse(readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").match(/run_worker_first = (\[.*\])/)[1]);
  assert.ok(first.includes("/profile") && first.includes("/profile.html"));
  const env = { ASSETS: { fetch: async () => new Response("<p>", { headers: { "content-type": "text/html" } }) } };
  assert.equal((await worker.fetch(new Request("https://live.test/profile"), env)).headers.get("content-security-policy"), STRICT_CSP);
});
