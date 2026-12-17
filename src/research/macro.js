// Macro series from official no-key sources. Pure: a catalog, request builders and parsers.
// A missing observation is null, never 0. Each series keeps its unit and source.

export const MACRO_SOURCES = {
  worldbank: {
    name: "World Bank, World Development Indicators",
    url: "https://data.worldbank.org",
    license: "CC BY 4.0",
    licenseUrl: "https://datacatalog.worldbank.org/public-licenses",
    attribution: "Source: World Bank, World Development Indicators (CC BY 4.0).",
  },
  eurostat: {
    name: "Eurostat",
    url: "https://ec.europa.eu/eurostat",
    license: "Free reuse with acknowledgement (Commission Decision 2011/833/EU)",
    licenseUrl: "https://ec.europa.eu/eurostat/help/copyright-notice",
    attribution: "Source: Eurostat. Eurostat is not responsible for this use of the data.",
  },
  bls: {
    name: "U.S. Bureau of Labor Statistics",
    url: "https://www.bls.gov",
    license: "Public domain (U.S. government work); BLS asks to be cited",
    licenseUrl: "https://www.bls.gov/opub/copyright-information.htm",
    attribution: "Source: U.S. Bureau of Labor Statistics.",
  },
};

// Curated series. World Bank also accepts any indicator code; its unit then comes from the indicator name.
export const MACRO_SERIES = {
  worldbank: [
    { id: "NY.GDP.MKTP.KD.ZG", label: "GDP growth", unit: "annual %" },
    { id: "NY.GDP.MKTP.CD", label: "GDP", unit: "current US$" },
    { id: "NY.GDP.PCAP.CD", label: "GDP per person", unit: "current US$" },
    { id: "FP.CPI.TOTL.ZG", label: "Inflation, consumer prices", unit: "annual %" },
    { id: "SL.UEM.TOTL.ZS", label: "Unemployment (ILO modelled estimate)", unit: "% of labour force" },
    { id: "GC.DOD.TOTL.GD.ZS", label: "Central government debt", unit: "% of GDP" },
    { id: "BN.CAB.XOKA.GD.ZS", label: "Current account balance", unit: "% of GDP" },
    { id: "NE.EXP.GNFS.ZS", label: "Exports of goods and services", unit: "% of GDP" },
    { id: "FR.INR.RINR", label: "Real interest rate", unit: "%" },
    { id: "SP.POP.TOTL", label: "Population", unit: "people" },
  ],
  eurostat: [
    { id: "une_rt_m", label: "Unemployment rate, monthly, seasonally adjusted", unit: "% of labour force", query: { s_adj: "SA", age: "TOTAL", sex: "T", unit: "PC_ACT" } },
    { id: "prc_hicp_minr", label: "HICP inflation, annual rate of change", unit: "%", query: { coicop18: "TOTAL", unit: "RCH_A" } },
  ],
  bls: [
    { id: "CUUR0000SA0", label: "CPI-U, all items, U.S. city average, not seasonally adjusted", unit: "index 1982-84=100" },
    { id: "CUSR0000SA0", label: "CPI-U, all items, seasonally adjusted", unit: "index 1982-84=100" },
    { id: "LNS14000000", label: "Unemployment rate, seasonally adjusted", unit: "%" },
    { id: "CES0000000001", label: "Total nonfarm employment, seasonally adjusted", unit: "thousands of jobs" },
    { id: "CES0500000003", label: "Average hourly earnings, total private, seasonally adjusted", unit: "US$ per hour" },
  ],
};

export const WB_INDICATOR = /^[A-Z][A-Z0-9]{1,9}(\.[A-Z0-9]{1,10}){1,6}$/;
export const WB_COUNTRY = /^[A-Z0-9]{3}$/;
export const ES_GEO = /^[A-Z][A-Z0-9_]{1,11}$/;

const toNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export function worldBankUrl(indicator, countries, fromYear, toYear) {
  return "https://api.worldbank.org/v2/country/" + countries.join(";") + "/indicator/" + indicator + "?format=json&per_page=1000&date=" + fromYear + ":" + toYear;
}

/** World Bank v2 JSON: [meta, rows]. Returns one series per country, oldest first. */
export function parseWorldBank(json, curated = null) {
  if (!Array.isArray(json)) throw new Error("Unexpected World Bank response");
  if (json[0]?.message) throw new Error("World Bank: " + String(json[0].message[0]?.value || "error").slice(0, 120));
  const meta = json[0] || {}, rows = Array.isArray(json[1]) ? json[1] : [];
  const byCountry = new Map();
  for (const r of rows) {
    const code = r.countryiso3code || r.country?.id;
    if (!code) continue;
    if (!byCountry.has(code)) byCountry.set(code, { id: r.indicator?.id, label: curated?.label || r.indicator?.value || r.indicator?.id, country: code, countryName: r.country?.value || code, unit: curated?.unit || unitFromName(r.indicator?.value), points: [] });
    if (/^\d{4}$/.test(String(r.date))) byCountry.get(code).points.push({ date: String(r.date), value: toNum(r.value) });
  }
  const series = [...byCountry.values()].map((s) => ({ ...s, points: s.points.sort((a, b) => a.date.localeCompare(b.date)) }));
  return { lastUpdated: meta.lastupdated || null, series };
}
// The World Bank puts the unit in brackets at the end of an indicator name, e.g. "GDP (current US$)".
export const unitFromName = (name) => /\(([^()]+)\)\s*$/.exec(String(name || ""))?.[1] || "as named by the source";

export function eurostatUrl(dataset, geos, query, since) {
  const params = new URLSearchParams({ format: "JSON", lang: "EN" });
  for (const g of geos) params.append("geo", g);
  for (const [k, v] of Object.entries(query)) params.append(k, v);
  if (since) params.set("sinceTimePeriod", since);
  return "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/" + dataset + "?" + params.toString();
}

/** Eurostat JSON-stat 2.0 with every dimension but geo and time fixed to one value. */
export function parseEurostat(json, curated) {
  if (!json || json.class !== "dataset" || !Array.isArray(json.id)) throw new Error("Unexpected Eurostat response");
  const ids = json.id, sizes = json.size;
  const geoAt = ids.indexOf("geo"), timeAt = ids.indexOf("time");
  if (geoAt < 0 || timeAt < 0) throw new Error("Eurostat response lacks geo or time");
  for (let i = 0; i < ids.length; i++) if (i !== geoAt && i !== timeAt && sizes[i] !== 1) throw new Error("Eurostat response has more than one value for " + ids[i]);
  const geo = json.dimension.geo.category, time = json.dimension.time.category;
  const geoKeys = Object.entries(geo.index).sort((a, b) => a[1] - b[1]).map(([k]) => k);
  const timeKeys = Object.entries(time.index).sort((a, b) => a[1] - b[1]).map(([k]) => k);
  // Row-major index over all dimensions; fixed dimensions contribute 0.
  const stride = (dim) => sizes.slice(dim + 1).reduce((a, b) => a * b, 1);
  const gs = stride(geoAt), ts = stride(timeAt);
  const series = geoKeys.map((g, gi) => ({
    id: curated.id, label: curated.label, country: g, countryName: geo.label?.[g] || g, unit: curated.unit,
    points: timeKeys.map((t, ti) => {
      const k = String(gi * gs + ti * ts);
      const flag = json.status?.[k];
      return { date: t, value: toNum(json.value?.[k]), ...(flag ? { flag: String(flag).slice(0, 4) } : {}) };
    }),
  }));
  return { lastUpdated: json.updated || null, series, flags: json.extension?.status?.label || null };
}

/** BLS public API v1 response. Monthly periods M01-M12 become YYYY-MM; annual averages (M13) are skipped. */
export function parseBls(json) {
  if (json?.status !== "REQUEST_SUCCEEDED") throw new Error("BLS: " + String(json?.message?.[0] || json?.status || "request failed").slice(0, 160));
  const series = (json.Results?.series || []).map((s) => {
    const curated = MACRO_SERIES.bls.find((c) => c.id === s.seriesID);
    const points = (s.data || []).filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period) && /^\d{4}$/.test(d.year))
      .map((d) => ({ date: d.year + "-" + d.period.slice(1), value: d.value === "-" ? null : toNum(d.value), ...(d.latest === "true" ? { latest: true } : {}) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { id: s.seriesID, label: curated?.label || s.seriesID, country: "USA", countryName: "United States", unit: curated?.unit || "as published", points };
  });
  return { lastUpdated: null, series, messages: (json.message || []).map((m) => String(m).slice(0, 200)).slice(0, 4) };
}

/** Last known value of a series, or null. */
export function lastKnown(series) {
  for (let i = series.points.length - 1; i >= 0; i--) if (series.points[i].value !== null) return series.points[i];
  return null;
}
