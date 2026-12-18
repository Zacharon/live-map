import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { MACRO_SERIES } from "../src/research/macro.js";
import { SNAPSHOT_FORMAT, SNAPSHOT_FROM, compactWorldBank, seriesFromSnapshot, snapshotFile, withWorldBankSnapshot } from "../src/research/worldbank-snapshot.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/research/worldbank-gdp-growth-usa-deu-jpn.json", import.meta.url), "utf8"));
const curated = MACRO_SERIES.worldbank.find((s) => s.id === "NY.GDP.MKTP.KD.ZG");
const dir = new URL("../data/research/worldbank/", import.meta.url);
const read = (id) => JSON.parse(readFileSync(new URL(snapshotFile(id), dir), "utf8"));

test("compactWorldBank copies values by year and keeps nulls", () => {
  const snap = compactWorldBank(fixture, curated, { fetchedAt: "2026-12-17", from: 2015 });
  assert.equal(snap.format, SNAPSHOT_FORMAT);
  assert.equal(snap.license, "CC BY 4.0");
  assert.equal(snap.fetchedAt, "2026-12-17");
  assert.deepEqual(snap.countries.map((c) => c[0]), ["DEU", "JPN", "USA"]);
  const usa = snap.countries.find((c) => c[0] === "USA")[2];
  assert.equal(usa.length, snap.to - 2015 + 1);
  const row = fixture[1].find((r) => r.countryiso3code === "USA" && Number(r.date) === snap.to);
  assert.equal(usa.at(-1), row.value === null ? null : Number(row.value), "copied, not rounded or filled");
  assert.throws(() => compactWorldBank([{ message: [{ value: "Invalid value" }] }], curated, {}), /World Bank: Invalid value/);
  const back = seriesFromSnapshot(snap, ["usa", "XXX"], 2020);
  assert.equal(back.series.length, 1, "unknown countries are absent, not invented");
  assert.equal(back.series[0].points[0].date, "2020");
});

test("the committed snapshot covers every curated series, all countries, 2000 to latest, under 1.5 MB", () => {
  let total = 0;
  for (const s of MACRO_SERIES.worldbank) {
    const snap = read(s.id);
    total += statSync(new URL(snapshotFile(s.id), dir)).size;
    assert.equal(snap.format, SNAPSHOT_FORMAT, s.id);
    assert.equal(snap.id, s.id);
    assert.equal(snap.from, SNAPSHOT_FROM);
    assert.ok(snap.to >= 2024, s.id + " reaches " + snap.to);
    assert.match(snap.fetchedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(snap.license, "CC BY 4.0");
    assert.match(snap.attribution, /World Bank/);
    assert.ok(snap.countries.length >= 90, s.id + " has " + snap.countries.length + " countries");
    assert.ok(snap.countries.some((c) => c[0] === "USA"), s.id + " includes USA");
    for (const [code, , values] of snap.countries) {
      assert.match(code, /^[A-Z0-9]{3}$/);
      assert.equal(values.length, snap.to - snap.from + 1, s.id + " " + code);
      assert.ok(values.every((v) => v === null || Number.isFinite(v)));
    }
  }
  assert.ok(total < 1_500_000, "total " + total + " bytes");
});

const failing = (error = "HTTP 502") => ({ load: async () => ({ state: "failed", error }), clear: () => {} });

test("a failed World Bank request shows the dated snapshot, labelled stale and never live", async () => {
  const urls = [];
  const client = withWorldBankSnapshot(failing(), async (url) => { urls.push(url); return read("SP.POP.TOTL"); });
  const r = await client.load("macro", { source: "worldbank", series: "SP.POP.TOTL", countries: " USA , IND ", from: "2010" });
  assert.equal(r.state, "stale");
  assert.deepEqual(urls, ["/data/research/worldbank/SP.POP.TOTL.json"]);
  assert.equal(r.data.snapshot, true);
  assert.equal(r.data.stale, true);
  assert.match(r.data.source.name, /saved copy/);
  assert.match(r.data.staleReason, /did not answer \(HTTP 502\).*downloaded on \d{4}-\d{2}-\d{2}, not live/);
  assert.deepEqual(r.data.series.map((s) => s.country).sort(), ["IND", "USA"]);
  assert.equal(r.data.series[0].points[0].date, "2010");
  await client.load("macro", { source: "worldbank", series: "SP.POP.TOTL", countries: "USA" });
  assert.equal(urls.length, 1, "the file is fetched once");
  assert.equal(typeof client.clear, "function");
});

test("no snapshot is invented: other series, other sources and a missing file stay failed with the reason", async () => {
  const client = withWorldBankSnapshot(failing("timeout"), async () => assert.fail("not fetched"));
  const custom = await client.load("macro", { source: "worldbank", series: "NY.GDP.PCAP.KD" });
  assert.equal(custom.state, "failed");
  assert.match(custom.error, /World Bank did not answer \(timeout\); a saved copy exists only for the listed series/);
  assert.equal((await client.load("macro", { source: "eurostat", series: "une_rt_m" })).error, "timeout");
  assert.equal((await client.load("company", {})).error, "timeout");
  const gone = withWorldBankSnapshot(failing(), async () => { throw new Error("HTTP 404"); });
  const r = await gone.load("macro", {});
  assert.equal(r.state, "failed");
  assert.match(r.error, /saved copy could not be loaded/);
  const live = withWorldBankSnapshot({ load: async () => ({ state: "ok", data: { series: [] } }) }, async () => assert.fail("not used when live works"));
  assert.equal((await live.load("macro", {})).state, "ok");
});
