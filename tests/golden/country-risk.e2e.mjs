// Golden path "country-risk", end to end: /api/countries and /api/country-risk over HTTP
// through the real Netlify handlers with a stubbed USGS quake in Japan, then the
// /countries page in a headless browser. No live provider is contacted.
// Run: node tests/golden/country-risk.e2e.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { installUpstream } from "./lib/upstream.mjs";
import { startSite } from "./lib/site.mjs";
import { launch } from "./lib/browser.mjs";
import { COUNTRIES } from "../../src/data/countries.js";
import { ciiLevel, scoreDistributionWarnings } from "../../src/risk/country-risk.js";
import { CII_LEVELS } from "../../src/config.js";

/** @typedef {ReturnType<typeof ciiLevel>} Level */
/**
 * @typedef {object} CountryScore
 * @property {string} iso2
 * @property {string} iso3
 * @property {string} countryName
 * @property {string} region
 * @property {number} score
 * @property {number} rawScore
 * @property {number} confidence
 * @property {number} completeness
 * @property {string} level
 * @property {string} levelLabel
 * @property {number} activeEvents
 * @property {number} unknownSeverityEvents
 * @property {number} calculatedAt
 * @property {{ id: string, rawValue: number, contribution: number }[]} factors
 * @property {string[]} limitations
 */
/**
 * @typedef {object} RiskBody
 * @property {{ scores: CountryScore[], distributionWarnings: string[], calculatedAt: number }} data
 * @property {Record<string, { status?: string, ok?: boolean, count?: number }>} sourceStatus
 * @property {string[]} warnings
 */

// Two reviewed quakes in Japan, far enough apart in place that the event
// deduplication keeps both, inside the default 168-hour window.
// The Oceania quakes lift New Zealand, Papua New Guinea and Vanuatu to Australia's
// score, so the region trips the low-variance distribution warning. That gives the
// warnings a non-empty value to carry through the ?country= filter.
const NOW = Date.now();
/** @param {string} id @param {number} mag @param {number} ageMs @param {[number, number]} lonLat @param {string} [where] */
const quake = (id, mag, ageMs, [lon, lat], where = "Japan") => ({
  id, type: "Feature", geometry: { type: "Point", coordinates: [lon, lat, 10] },
  properties: { mag, title: `M ${mag} - Golden fixture, ${where}`, place: `Golden fixture, ${where}`, time: NOW - ageMs, updated: NOW - ageMs + 30_000, status: "reviewed", url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}` },
});
const OCEANIA_FIXTURES = ["NZL", "PNG", "VUT"];
const oceaniaQuakes = [
  quake("golden-nz-1", 6.0, 120_000, [174, -41], "New Zealand"),
  quake("golden-pg-1", 5.8, 180_000, [145, -6], "Papua New Guinea"),
  quake("golden-vu-1", 7.0, 240_000, [167, -15], "Vanuatu"),
  quake("golden-vu-2", 6.8, 300_000, [168, -17], "Vanuatu"),
  quake("golden-vu-3", 6.6, 360_000, [169, -19], "Vanuatu"),
  quake("golden-vu-4", 6.5, 420_000, [166.5, -14], "Vanuatu"),
];
const upstream = installUpstream([
  (url) => (url.hostname === "earthquake.usgs.gov" ? Response.json({ type: "FeatureCollection", features: [quake("golden-jp-1", 6.2, 60_000, [140.1, 35.6]), quake("golden-jp-2", 5.1, 3_600_000, [132.5, 34.0]), ...oceaniaQuakes] }) : undefined),
  (url) => (url.hostname === "eonet.gsfc.nasa.gov" ? Response.json({ events: [] }) : undefined),
  (url) => (url.hostname === "api.weather.gov" ? Response.json({ features: [] }) : undefined),
]);
/** @type {Awaited<ReturnType<typeof startSite>>} */
let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); upstream.restore(); });

/** @param {string} path */
async function get(path) {
  const response = await fetch(`${site.origin}${path}`);
  assert.match(String(response.headers.get("content-type")), /application\/json/);
  return { status: response.status, body: /** @type {any} */ (await response.json()) };
}
/** @param {string} query @returns {Promise<RiskBody>} */
async function risk(query = "") {
  const { status, body } = await get(`/api/country-risk${query}`);
  assert.equal(status, 200, `${query}: ${JSON.stringify(body.warnings)}`);
  return body;
}
/** @param {CountryScore} score */
function assertScoreShape(score) {
  for (const key of /** @type {const} */ (["score", "rawScore", "confidence", "completeness"])) {
    assert.ok(Number.isInteger(score[key]) && score[key] >= 0 && score[key] <= 100, `${score.iso3} ${key}=${score[key]}`);
  }
  assert.equal(score.level, ciiLevel(score.score).level);
  assert.equal(score.levelLabel, ciiLevel(score.score).label);
}

test("/api/countries returns one country by code or alias, 404 for an unknown code", async () => {
  const all = await get("/api/countries");
  assert.equal(all.status, 200);
  assert.equal(all.body.data.length, COUNTRIES.length);
  assert.equal(all.body.sourceStatus.countrySeed.count, COUNTRIES.length);

  for (const code of ["UKR", "UA", "ukr"]) {
    const one = await get(`/api/countries?country=${code}`);
    assert.equal(one.status, 200, code);
    assert.equal(one.body.data.iso3, "UKR", code);
    assert.equal(one.body.data.name, "Ukraine");
    assert.deepEqual(one.body.warnings, []);
  }

  const uk = await get("/api/countries?country=UK");
  assert.equal(uk.status, 200);
  assert.equal(uk.body.data.iso3, "GBR");

  for (const code of ["NOPE", "JPNX", "J1"]) {
    const missing = await get(`/api/countries?country=${code}`);
    assert.equal(missing.status, 404, code);
    assert.equal(missing.body.data, null, code);
    assert.equal(missing.body.warnings.length, 1, code);
    assert.match(missing.body.warnings[0], /^Unknown country /);
  }
});

test("/api/country-risk returns scores, distribution warnings, calculation time and source status", async () => {
  const started = Date.now();
  const body = await risk();
  assert.equal(body.data.scores.length, COUNTRIES.length);
  assert.deepEqual(body.data.scores.map((score) => score.iso3).sort(), COUNTRIES.map((country) => country.iso3).sort());
  body.data.scores.forEach(assertScoreShape);
  for (let index = 1; index < body.data.scores.length; index += 1) assert.ok(body.data.scores[index - 1].score >= body.data.scores[index].score, "sorted by score");
  assert.ok(Array.isArray(body.data.distributionWarnings));
  assert.deepEqual(body.data.distributionWarnings, scoreDistributionWarnings(body.data.scores));
  assert.ok(body.data.calculatedAt >= started && body.data.calculatedAt <= Date.now());
  assert.ok(body.data.scores.every((score) => score.calculatedAt === body.data.calculatedAt));
  assert.equal(body.sourceStatus.countrySeed.status, "operational");
  assert.equal(typeof body.sourceStatus.liveEvents.status, "string");
  assert.equal(body.sourceStatus.usgs.ok, true);
  assert.ok(upstream.calls.some((call) => call.host === "earthquake.usgs.gov"), "the quake came from the stub");

  // The stubbed quakes reach Japan's hazard pressure, and only Japan's.
  const japan = /** @type {CountryScore} */ (body.data.scores.find((score) => score.iso3 === "JPN"));
  assert.equal(japan.activeEvents, 2);
  assert.equal(japan.unknownSeverityEvents, 0);
  const hazards = /** @type {{ rawValue: number, contribution: number }} */ (japan.factors.find((factor) => factor.id === "recentHazards"));
  assert.ok(hazards.rawValue > 0 && hazards.contribution > 0, "quake pressure counted");
  assert.ok(japan.limitations.some((line) => /not an official rating/.test(line)));
  const fixtureCountries = new Set(["JPN", ...OCEANIA_FIXTURES]);
  assert.ok(body.data.scores.filter((score) => !fixtureCountries.has(score.iso3)).every((score) => score.activeEvents === 0));
  assert.ok(OCEANIA_FIXTURES.every((iso3) => body.data.scores.find((score) => score.iso3 === iso3)?.activeEvents), "Oceania fixtures reached their countries");
});

test("/api/country-risk?country= returns exactly one score for that country", async () => {
  for (const code of ["JPN", "jpn", "JP"]) {
    const body = await risk(`?country=${code}`);
    assert.equal(body.data.scores.length, 1, code);
    assert.equal(body.data.scores[0].iso3, "JPN");
    assert.equal(body.data.scores[0].countryName, "Japan");
    assertScoreShape(body.data.scores[0]);
    assert.ok(Array.isArray(body.data.distributionWarnings));
  }
});

test("/api/country-risk?country= keeps the distribution warnings of all scores", async () => {
  const all = await risk();
  const expected = scoreDistributionWarnings(all.data.scores);
  assert.ok(expected.length > 0, "the Oceania fixtures produce a distribution warning");
  assert.deepEqual(all.data.distributionWarnings, expected);
  for (const code of ["JPN", "VUT"]) {
    const one = await risk(`?country=${code}`);
    assert.equal(one.data.scores.length, 1, code);
    assert.deepEqual(one.data.distributionWarnings, expected, code);
  }
});

test("/api/country-risk and /api/countries resolve a country the same way", async () => {
  const uk = await risk("?country=UK");
  assert.ok(uk.data.scores.length === 1 && uk.data.scores[0].iso3 === "GBR", `UK resolved to ${JSON.stringify(uk.data.scores.map((score) => score.iso3))}`);
  assert.equal((await get("/api/countries?country=UK")).body.data.iso3, uk.data.scores[0].iso3);

  for (const code of ["JPNX", "NOPE", "J1"]) {
    const riskMissing = await get(`/api/country-risk?country=${code}`);
    const countryMissing = await get(`/api/countries?country=${code}`);
    assert.equal(riskMissing.status, 404, `country-risk ${code}`);
    assert.equal(countryMissing.status, 404, `countries ${code}`);
    assert.equal(riskMissing.body.data, null, code);
    assert.deepEqual(riskMissing.body.warnings, countryMissing.body.warnings, code);
  }
});

test("browser: /countries lists Japan with a level label and links the methodology and limits", async () => {
  const page = await launch();
  try {
    // The countries page does not set liveMapReady, so wait on its own rows.
    await page.evaluate(`location.href = ${JSON.stringify(`${site.origin}/countries`)}`);
    await page.waitFor(`location.pathname === "/countries" && document.readyState === "complete" && document.querySelectorAll(".country-score-row").length > 0 && /Scores loaded/.test(document.getElementById("countriesStatus").textContent)`, 20_000);
    /** @type {{ rows: number, name: string, score: number, level: string, status: string, methodology: string | null, limits: boolean, disclaimer: string }} */
    const view = /** @type {any} */ (await page.evaluate(`(() => {
      const row = document.querySelector('.country-score-row[data-country="JPN"]');
      return {
        rows: document.querySelectorAll(".country-score-row").length,
        name: row.querySelector(".c-name strong").textContent,
        score: Number(row.querySelector(".c-score > span:not(.vh)").textContent),
        level: row.querySelector(".c-level").lastChild.textContent,
        status: document.getElementById("countriesStatus").textContent,
        methodology: document.querySelector('#countryDetail a[href="/docs/CII_V2_METHODOLOGY.md"]')?.textContent ?? null,
        limits: [...document.querySelectorAll("nav a")].some((link) => link.getAttribute("href") === "/about.html" && /Limits/.test(link.textContent)),
        disclaimer: document.getElementById("countryDisclaimer")?.textContent ?? "",
      };
    })()`));
    assert.equal(view.rows, COUNTRIES.length);
    assert.equal(view.name, "Japan");
    assert.ok(CII_LEVELS.some((level) => level.label === view.level), `level label ${view.level}`);
    assert.equal(view.level, ciiLevel(view.score).label);
    assert.match(view.status, /distribution warning/);
    assert.equal(view.methodology, "Methodology");
    assert.equal(view.limits, true);
    assert.match(view.disclaimer, /not an official rating/, "the page says the scores are not an official rating");
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});
