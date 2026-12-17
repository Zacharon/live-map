// Pure parsers for the public market data this workspace shows. They are shared by the server
// adapter (src/api/market-data-response.js) and the tests. A value that is missing, empty or not
// a finite number becomes null. It never becomes 0, because Number(null) and Number("") are 0.

export function toNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const isoDay = (value) => (/^\d{4}-\d\d-\d\d/.test(String(value)) ? String(value).slice(0, 10) : null);

const TENORS = {
  BC_1MONTH: "1M", BC_1_5MONTH: "1.5M", BC_2MONTH: "2M", BC_3MONTH: "3M", BC_4MONTH: "4M", BC_6MONTH: "6M",
  BC_1YEAR: "1Y", BC_2YEAR: "2Y", BC_3YEAR: "3Y", BC_5YEAR: "5Y", BC_7YEAR: "7Y", BC_10YEAR: "10Y", BC_20YEAR: "20Y", BC_30YEAR: "30Y",
};
export const TREASURY_TENORS = Object.values(TENORS);

/** U.S. Treasury daily par yield curve (Atom/OData XML). Newest last. A tenor with no value is null. */
export function parseTreasuryYieldXml(xml) {
  const rows = [];
  for (const entry of String(xml).split("<entry>").slice(1)) {
    const date = isoDay(/<d:NEW_DATE[^>]*>([^<]*)</.exec(entry)?.[1]);
    if (!date) continue;
    const rates = {};
    for (const [field, tenor] of Object.entries(TENORS)) {
      const match = new RegExp("<d:" + field + "(?:\\s[^>]*)?(?:/>|>([^<]*)</d:" + field + ">)").exec(entry);
      rates[tenor] = match ? toNumber(match[1]) : null;
    }
    rows.push({ date, rates });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/** ECB data API, SDMX-JSON 1.0. One entry per series with its dimension values and dated points. */
export function parseEcbSdmx(json) {
  const structure = json?.structure?.dimensions;
  const times = structure?.observation?.[0]?.values;
  const seriesDims = structure?.series || [];
  const set = json?.dataSets?.[0]?.series;
  if (!Array.isArray(times) || !set || typeof set !== "object") return [];
  return Object.entries(set).map(([key, series]) => {
    const dimensions = {};
    key.split(":").forEach((position, index) => {
      const dimension = seriesDims[index];
      if (dimension) dimensions[dimension.id] = dimension.values?.[Number(position)]?.id ?? null;
    });
    const points = Object.entries(series.observations || {}).map(([index, observation]) => ({
      date: isoDay(times[Number(index)]?.id ?? times[Number(index)]?.name),
      close: toNumber(observation?.[0]),
    })).filter((point) => point.date && point.close !== null).sort((a, b) => a.date.localeCompare(b.date));
    return { dimensions, points };
  });
}

/** Frankfurter: `{base, date, rates}` for latest, `{rates: {date: {CUR: v}}}` for a range. */
export function parseFrankfurter(json) {
  const base = typeof json?.base === "string" ? json.base : null;
  if (json?.rates && typeof json.start_date === "string") {
    const byCurrency = new Map();
    for (const [date, day] of Object.entries(json.rates).sort(([a], [b]) => a.localeCompare(b))) {
      for (const [currency, raw] of Object.entries(day || {})) {
        const value = toNumber(raw);
        if (value === null || !isoDay(date)) continue;
        if (!byCurrency.has(currency)) byCurrency.set(currency, []);
        byCurrency.get(currency).push({ date, close: value });
      }
    }
    return { base, kind: "range", series: Object.fromEntries(byCurrency) };
  }
  const rates = {};
  for (const [currency, raw] of Object.entries(json?.rates || {})) rates[currency] = toNumber(raw);
  return { base, kind: "latest", date: isoDay(json?.date), rates };
}

/** Coinbase Exchange 24-hour product stats. Change is computed only when both open and last exist. */
export function parseCoinbaseStats(json) {
  const open = toNumber(json?.open), last = toNumber(json?.last);
  return {
    last, open, high: toNumber(json?.high), low: toNumber(json?.low), volume: toNumber(json?.volume),
    change: open !== null && last !== null ? last - open : null,
    percent: open !== null && open !== 0 && last !== null ? ((last - open) / open) * 100 : null,
  };
}

/** CFTC Commitments of Traders, legacy futures-only. Net is null unless long and short are both known. */
export function parseCftcRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const long = toNumber(row.noncomm_positions_long_all), short = toNumber(row.noncomm_positions_short_all);
    const commLong = toNumber(row.comm_positions_long_all), commShort = toNumber(row.comm_positions_short_all);
    return {
      date: isoDay(row.report_date_as_yyyy_mm_dd),
      market: typeof row.market_and_exchange_names === "string" ? row.market_and_exchange_names.trim() : null,
      code: typeof row.cftc_contract_market_code === "string" ? row.cftc_contract_market_code.trim() : null,
      openInterest: toNumber(row.open_interest_all),
      nonCommercialLong: long, nonCommercialShort: short,
      nonCommercialNet: long !== null && short !== null ? long - short : null,
      commercialLong: commLong, commercialShort: commShort,
      commercialNet: commLong !== null && commShort !== null ? commLong - commShort : null,
    };
  }).filter((row) => row.date).sort((a, b) => a.date.localeCompare(b.date));
}

/** Coinbase Exchange daily candles: [[time, low, high, open, close, volume], ...], newest first. Oldest first out. */
export function parseCoinbaseCandles(json) {
  if (!Array.isArray(json)) throw new Error("Unexpected candles response");
  const byDate = new Map();
  for (const row of json) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const time = toNumber(row[0]), close = toNumber(row[4]);
    if (time === null || close === null || close <= 0) continue;
    byDate.set(new Date(time * 1000).toISOString().slice(0, 10), close);
  }
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close }));
}
