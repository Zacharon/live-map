// Dated World Bank snapshot: one static file per curated series in data/research/worldbank/, written by
// scripts/research/fetch-worldbank.mjs. The macro explorer uses it only when the live World Bank API does
// not answer, and labels it with its download date. It is never presented as live. These are annual
// series, so a dated copy is an honest substitute.
import { MACRO_SERIES, MACRO_SOURCES, WB_COUNTRY } from "./macro.js";

export const SNAPSHOT_FORMAT = "live-map-worldbank-snapshot/1";
export const SNAPSHOT_PATH = "/data/research/worldbank/";
export const SNAPSHOT_FROM = 2000;
export const snapshotFile = (id) => id + ".json";

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Reduces one World Bank API reply for all countries (`/country/all/indicator/<id>?format=json`) to the
 * compact snapshot shape: years once, then [iso3, name, values by year]. Values are copied, not rounded;
 * a missing value stays null.
 */
export function compactWorldBank(json, curated, { fetchedAt, from = SNAPSHOT_FROM } = {}) {
  if (Array.isArray(json) && json[0]?.message) throw new Error("World Bank: " + String(json[0].message[0]?.value || "error").slice(0, 120));
  if (!Array.isArray(json) || !Array.isArray(json[1])) throw new Error("Unexpected World Bank response");
  const rows = json[1].filter((r) => /^\d{4}$/.test(String(r.date)) && Number(r.date) >= from);
  if (!rows.length) throw new Error("World Bank returned no rows for " + curated.id);
  const to = Math.max(...rows.map((r) => Number(r.date)));
  const width = to - from + 1;
  const byCountry = new Map();
  for (const r of rows) {
    const code = String(r.countryiso3code || "").toUpperCase();
    if (!WB_COUNTRY.test(code)) continue; // a few aggregates have no ISO3 code; the API cannot be asked for them either
    if (!byCountry.has(code)) byCountry.set(code, [code, String(r.country?.value || code).slice(0, 80), Array.from({ length: width }, () => null)]);
    byCountry.get(code)[2][Number(r.date) - from] = num(r.value);
  }
  const countries = [...byCountry.values()].filter((c) => c[2].some((v) => v !== null)).sort((a, b) => a[0].localeCompare(b[0]));
  const m = MACRO_SOURCES.worldbank;
  return {
    format: SNAPSHOT_FORMAT, id: curated.id, label: curated.label, unit: curated.unit,
    source: m.name, url: m.url, license: m.license, licenseUrl: m.licenseUrl, attribution: m.attribution,
    fetchedAt, lastUpdated: json[0]?.lastupdated || null, from, to, countries,
  };
}

/** The snapshot as the same series shape parseWorldBank returns, for the requested countries and years. */
export function seriesFromSnapshot(snapshot, countries, from = SNAPSHOT_FROM) {
  if (snapshot?.format !== SNAPSHOT_FORMAT || !Array.isArray(snapshot.countries)) throw new Error("Unreadable World Bank snapshot");
  const wanted = new Set(countries.map((c) => String(c).toUpperCase()));
  const series = snapshot.countries.filter(([code]) => wanted.has(code)).map(([code, name, values]) => ({
    id: snapshot.id, label: snapshot.label, country: code, countryName: name, unit: snapshot.unit,
    points: values.map((value, i) => ({ date: String(snapshot.from + i), value })).filter((p) => Number(p.date) >= from),
  }));
  return { lastUpdated: snapshot.lastUpdated, series };
}

const isCurated = (id) => MACRO_SERIES.worldbank.some((s) => s.id === id);

/**
 * Wraps the research data client. When a World Bank macro request fails, the dated snapshot for that
 * series is loaded from the site's own static files and returned as stale, labelled with its date.
 * Everything else passes through untouched.
 */
export function withWorldBankSnapshot(client, fetchJson, { base = SNAPSHOT_PATH } = {}) {
  const files = new Map();
  async function load(dataset, params = {}, options) {
    const result = await client.load(dataset, params, options);
    if (dataset !== "macro" || (params.source || "worldbank") !== "worldbank" || result.state !== "failed") return result;
    const id = params.series || "NY.GDP.MKTP.KD.ZG";
    const why = "The World Bank did not answer (" + result.error + ")";
    if (!isCurated(id)) return { ...result, error: why + "; a saved copy exists only for the listed series" };
    try {
      if (!files.has(id)) files.set(id, Promise.resolve(fetchJson(base + snapshotFile(id))).catch((error) => { files.delete(id); throw error; }));
      const snapshot = await files.get(id);
      const countries = String(params.countries || "USA,CHN,DEU,JPN,GBR").split(",").map((c) => c.trim()).filter(Boolean);
      const from = Number(params.from) || SNAPSHOT_FROM;
      const { series } = seriesFromSnapshot(snapshot, countries, from);
      return { state: "stale", fetchedAt: Date.parse(snapshot.fetchedAt) || null, data: {
        source: { name: snapshot.source + " (saved copy)", url: snapshot.url, terms: snapshot.license }, sourceId: "worldbank", seriesId: id, curated: true,
        asOf: snapshot.fetchedAt, lastUpdated: snapshot.lastUpdated, series, stale: true, snapshot: true,
        staleReason: why + ". Showing the copy downloaded on " + snapshot.fetchedAt + ", not live data.",
      } };
    } catch {
      return { ...result, error: why + " and the saved copy could not be loaded" };
    }
  }
  return { ...client, load };
}
