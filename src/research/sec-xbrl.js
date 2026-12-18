// SEC EDGAR XBRL: company search, statements, ratios and the frames screener. Pure functions over
// the SEC's own JSON (companyfacts, submissions, frames, company_tickers). Nothing here fetches.
//
// Honesty rules, all tested:
// - A line uses the first tag in its candidate list that has a value for that exact period. The tag
//   used is kept per cell, so a company that switched tags shows which one each year came from.
//   Tags are never added together.
// - A period missing every candidate tag is unknown (null), never 0.
// - When later filings report a different value for the same period, the latest filed value is shown
//   and the earlier one is kept as `restated`.
// - Periods are taken from the facts' own start and end dates. Fiscal year labels come from the
//   filing that first reported the period, so a 52/53-week year or an odd year end is labelled as filed.

const DAY = 864e5;
const days = (start, end) => (Date.parse(end) - Date.parse(start)) / DAY;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export const STATEMENTS = {
  income: {
    title: "Income statement",
    kind: "duration",
    lines: [
      { id: "revenue", label: "Revenue", unit: "USD", tags: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "SalesRevenueGoodsNet"] },
      { id: "costOfRevenue", label: "Cost of revenue", unit: "USD", tags: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"] },
      { id: "grossProfit", label: "Gross profit", unit: "USD", tags: ["GrossProfit"] },
      { id: "rnd", label: "Research and development", unit: "USD", tags: ["ResearchAndDevelopmentExpense"] },
      { id: "operatingIncome", label: "Operating income", unit: "USD", tags: ["OperatingIncomeLoss"] },
      { id: "netIncome", label: "Net income", unit: "USD", tags: ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"] },
      { id: "epsBasic", label: "EPS, basic", unit: "USD/shares", tags: ["EarningsPerShareBasic"] },
      { id: "epsDiluted", label: "EPS, diluted", unit: "USD/shares", tags: ["EarningsPerShareDiluted"] },
      { id: "dps", label: "Dividends declared per share", unit: "USD/shares", tags: ["CommonStockDividendsPerShareDeclared"] },
    ],
  },
  balance: {
    title: "Balance sheet",
    kind: "instant",
    lines: [
      { id: "cash", label: "Cash and equivalents", unit: "USD", tags: ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"] },
      { id: "currentAssets", label: "Current assets", unit: "USD", tags: ["AssetsCurrent"] },
      { id: "assets", label: "Total assets", unit: "USD", tags: ["Assets"] },
      { id: "currentLiabilities", label: "Current liabilities", unit: "USD", tags: ["LiabilitiesCurrent"] },
      { id: "liabilities", label: "Total liabilities", unit: "USD", tags: ["Liabilities"] },
      { id: "longTermDebt", label: "Long-term debt (non-current)", unit: "USD", tags: ["LongTermDebtNoncurrent", "LongTermDebt"] },
      { id: "equity", label: "Shareholders' equity", unit: "USD", tags: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"] },
    ],
  },
  cash: {
    title: "Cash flow",
    kind: "duration",
    lines: [
      { id: "operatingCashFlow", label: "Operating cash flow", unit: "USD", tags: ["NetCashProvidedByUsedInOperatingActivities"] },
      { id: "capex", label: "Capital expenditure", unit: "USD", tags: ["PaymentsToAcquirePropertyPlantAndEquipment"] },
      { id: "investingCashFlow", label: "Investing cash flow", unit: "USD", tags: ["NetCashProvidedByUsedInInvestingActivities"] },
      { id: "financingCashFlow", label: "Financing cash flow", unit: "USD", tags: ["NetCashProvidedByUsedInFinancingActivities"] },
      { id: "dividendsPaid", label: "Dividends paid", unit: "USD", tags: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"] },
      { id: "buybacks", label: "Share repurchases", unit: "USD", tags: ["PaymentsForRepurchaseOfCommonStock"] },
    ],
  },
};

export const ALL_TAGS = [...new Set(Object.values(STATEMENTS).flatMap((s) => s.lines.flatMap((l) => l.tags)))];

// Ratios: every one names its formula, and is null when any input is unknown or a divisor is 0.
export const RATIOS = [
  { id: "grossMargin", label: "Gross margin", formula: "Gross profit / Revenue", percent: true, of: ["grossProfit", "revenue"] },
  { id: "operatingMargin", label: "Operating margin", formula: "Operating income / Revenue", percent: true, of: ["operatingIncome", "revenue"] },
  { id: "netMargin", label: "Net margin", formula: "Net income / Revenue", percent: true, of: ["netIncome", "revenue"] },
  { id: "roe", label: "Return on equity", formula: "Net income / Shareholders' equity at period end", percent: true, of: ["netIncome", "equity"] },
  { id: "roa", label: "Return on assets", formula: "Net income / Total assets at period end", percent: true, of: ["netIncome", "assets"] },
  { id: "currentRatio", label: "Current ratio", formula: "Current assets / Current liabilities", of: ["currentAssets", "currentLiabilities"] },
  { id: "debtToEquity", label: "Debt to equity", formula: "Long-term debt / Shareholders' equity", of: ["longTermDebt", "equity"] },
  { id: "freeCashFlow", label: "Free cash flow", formula: "Operating cash flow - Capital expenditure", money: true, of: ["operatingCashFlow", "capex"], minus: true },
];

const ANNUAL_FORMS = new Set(["10-K", "10-K/A", "10-KT", "10-KT/A"]);
const isAnnualSpan = (f) => f.start && days(f.start, f.end) >= 350 && days(f.start, f.end) <= 380;
const isQuarterSpan = (f) => f.start && days(f.start, f.end) >= 80 && days(f.start, f.end) <= 100;

/** All facts of one tag and unit, or []. */
function factsOf(companyfacts, tag, unit) {
  return companyfacts?.facts?.["us-gaap"]?.[tag]?.units?.[unit] || [];
}

/**
 * Reduces the facts of one tag for one period to a cell: the latest filed value, plus the earliest
 * different value as `restated`. Facts must already match the period.
 */
export function pickCell(facts, tag) {
  const usable = facts.filter((f) => isNum(f.val) && f.accn && f.filed);
  if (!usable.length) return null;
  const byFiled = [...usable].sort((a, b) => a.filed.localeCompare(b.filed) || a.accn.localeCompare(b.accn));
  const latest = byFiled.at(-1), first = byFiled[0];
  const cell = { val: latest.val, tag, accn: latest.accn, form: latest.form || null, filed: latest.filed };
  const earlier = byFiled.find((f) => f.val !== latest.val);
  if (earlier) cell.restated = { val: earlier.val, accn: earlier.accn, filed: earlier.filed, form: earlier.form || null };
  if (first.fy) cell.firstFy = first.fy;
  if (first.fp) cell.firstFp = first.fp;
  return cell;
}

/** Period keys for a company: annual (10-K, ~1 year) and quarterly (~3 months), newest first. */
export function choosePeriods(companyfacts, { annual = 6, quarters = 8 } = {}) {
  const annualMap = new Map(), quarterMap = new Map(), latestEndInFiling = new Map();
  const anchors = ["revenue", "netIncome", "operatingIncome", "operatingCashFlow"].map((id) => Object.values(STATEMENTS).flatMap((s) => s.lines).find((l) => l.id === id));
  const keep = (map, f) => { const prev = map.get(f.end); if (!prev || f.filed < prev.filed) map.set(f.end, { start: f.start, end: f.end, filed: f.filed, fy: f.fy, fp: f.fp, accn: f.accn }); };
  for (const line of anchors) {
    for (const tag of line.tags) {
      for (const f of factsOf(companyfacts, tag, "USD")) {
        if (!f.end || !f.filed || !f.accn) continue;
        const annualFact = isAnnualSpan(f) && ANNUAL_FORMS.has(f.form);
        if (!annualFact && !isQuarterSpan(f)) continue;
        if (annualFact) keep(annualMap, f); else keep(quarterMap, f);
        const k = f.accn + (annualFact ? "|A" : "|Q");
        if (!latestEndInFiling.has(k) || f.end > latestEndInFiling.get(k)) latestEndInFiling.set(k, f.end);
      }
    }
  }
  // A fiscal year label (fy, fp) belongs to the filing, not the period. It is used only when the period
  // is the newest one in the filing that first reported it, i.e. that filing's own year or quarter.
  const own = (p, suffix) => latestEndInFiling.get(p.accn + suffix) === p.end;
  const annualPeriods = [...annualMap.values()].sort((a, b) => b.end.localeCompare(a.end)).slice(0, annual)
    .map((p) => ({ key: p.end, start: p.start, end: p.end, label: own(p, "|A") && p.fp === "FY" && p.fy ? "FY" + p.fy : "Year to " + p.end }));
  const quarterPeriods = [...quarterMap.values()].sort((a, b) => b.end.localeCompare(a.end)).slice(0, quarters)
    .map((p) => ({ key: p.end, start: p.start, end: p.end, label: own(p, "|Q") && p.fy && /^Q[1-3]$/.test(p.fp) ? p.fp + " FY" + p.fy : own(p, "|Q") && p.fy && p.fp === "FY" ? "Q4 FY" + p.fy : "3 mo. to " + p.end }));
  return { annual: annualPeriods, quarterly: quarterPeriods };
}

function cellFor(companyfacts, line, period, kind, span) {
  for (const tag of line.tags) {
    const facts = factsOf(companyfacts, tag, line.unit).filter((f) => f.end === period.end && (kind === "instant"
      ? !f.start
      : f.start && (span === "annual" ? isAnnualSpan(f) : isQuarterSpan(f)) && Math.abs(days(f.start, period.start)) <= 7));
    const cell = pickCell(facts, tag);
    if (cell) return cell;
  }
  return null;
}

/**
 * Builds the three statements and ratios for annual or quarterly periods.
 * @returns {{ periods, statements: {id, title, lines: {id, label, unit, tags, cells: (cell|null)[], tagsUsed: string[]}[]}[], ratios, notes, restatements }}
 */
export function buildStatements(companyfacts, { span = "annual", count } = {}) {
  const shown = count ?? (span === "quarterly" ? 8 : 6);
  // One extra year (four extra quarters) is read so the oldest shown column can still have a growth rate.
  const chosen = choosePeriods(companyfacts, { annual: shown + 1, quarters: shown + 4 });
  const extended = span === "quarterly" ? chosen.quarterly : chosen.annual;
  const periods = extended.slice(0, shown);
  const statements = Object.entries(STATEMENTS).map(([id, def]) => ({
    id, title: def.title,
    lines: def.lines.map((line) => {
      const cells = periods.map((p) => cellFor(companyfacts, line, p, def.kind, span));
      return { id: line.id, label: line.label, unit: line.unit, tags: line.tags, cells, tagsUsed: [...new Set(cells.filter(Boolean).map((c) => c.tag))] };
    }),
  }));
  const byId = Object.fromEntries(statements.flatMap((s) => s.lines).map((l) => [l.id, l]));
  const ratios = RATIOS.map((r) => ({
    id: r.id, label: r.label, formula: r.formula, percent: !!r.percent, money: !!r.money,
    values: periods.map((_, i) => {
      const [a, b] = r.of.map((id) => byId[id].cells[i]?.val);
      if (!isNum(a) || !isNum(b)) return null;
      if (r.minus) return a - b;
      if (r.of[1] === "equity" && b <= 0) return null;
      return b === 0 ? null : r.percent ? (a / b) * 100 : a / b;
    }),
  }));
  const revenueLine = STATEMENTS.income.lines[0];
  const revenue = extended.map((p, i) => (i < periods.length ? byId.revenue.cells[i] : cellFor(companyfacts, revenueLine, p, "duration", span)));
  ratios.push({
    id: "revenueGrowth", label: "Revenue growth", formula: span === "quarterly" ? "Revenue / revenue of the same quarter a year earlier - 1 (same tag only)" : "Revenue / previous year's revenue - 1 (same tag only)", percent: true,
    values: periods.map((p, i) => {
      const prior = extended.findIndex((q) => Math.abs(days(q.end, p.end) - 365) <= 14 || Math.abs(days(q.end, p.end) - 364) <= 14);
      const now = revenue[i], before = prior >= 0 ? revenue[prior] : null;
      return now && before && now.tag === before.tag && before.val !== 0 ? (now.val / before.val - 1) * 100 : null;
    }),
  });
  const restatements = statements.flatMap((s) => s.lines.flatMap((l) => l.cells.map((c, i) => (c?.restated ? { line: l.label, period: periods[i].label, shown: c.val, earlier: c.restated.val, earlierFiled: c.restated.filed, filed: c.filed } : null)).filter(Boolean)));
  const notes = [
    "Values are as tagged in SEC XBRL filings (us-gaap taxonomy). Foreign filers reporting in IFRS are not covered.",
    "Unknown means no candidate tag had a value for that period. It is not zero.",
    span === "quarterly" ? "Quarters are 3-month periods as filed. Most 10-Q cash flows are year to date, so quarterly cash flow is often unknown. Fourth quarters appear only when a filing reports them." : "Years are the periods reported in 10-K filings; a fiscal year can end in any month.",
  ];
  return { span, periods, statements, ratios, restatements, notes };
}

/** Recent filings with links, from a submissions document. */
export function recentFilings(submissions, { forms = ["10-K", "10-Q", "8-K", "10-K/A", "10-Q/A", "20-F", "6-K", "DEF 14A"], limit = 12 } = {}) {
  const r = submissions?.filings?.recent;
  if (!r?.form) return [];
  const cik = String(Number(submissions.cik));
  const out = [];
  for (let i = 0; i < r.form.length && out.length < limit; i++) {
    if (!forms.includes(r.form[i])) continue;
    const accn = r.accessionNumber[i];
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accn || "")) continue;
    const folder = "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accn.replace(/-/g, "") + "/";
    out.push({ form: r.form[i], filed: r.filingDate[i] || null, reportDate: r.reportDate[i] || null, accn, indexUrl: folder + accn + "-index.htm",
      documentUrl: /^[\w.-]+$/.test(r.primaryDocument[i] || "") ? folder + r.primaryDocument[i] : null, description: r.primaryDocDescription?.[i] || null });
  }
  return out;
}

export const filingIndexUrl = (cik, accn) => "https://www.sec.gov/Archives/edgar/data/" + String(Number(cik)) + "/" + String(accn).replace(/-/g, "") + "/" + accn + "-index.htm";

/** company_tickers.json -> compact rows [cik, ticker, title]. */
export function reduceTickers(json) {
  const rows = [];
  for (const entry of Object.values(json || {})) {
    if (!entry || !Number.isInteger(entry.cik_str) || typeof entry.ticker !== "string" || typeof entry.title !== "string") continue;
    rows.push([entry.cik_str, entry.ticker.toUpperCase(), entry.title]);
  }
  return rows;
}

/** Search by ticker or name: exact ticker, then ticker prefix, then name words. At most `limit` results. */
export function searchTickers(rows, query, limit = 10) {
  const q = String(query || "").trim().toUpperCase();
  if (!q) return [];
  const scored = [];
  for (const [cik, ticker, title] of rows) {
    const name = title.toUpperCase();
    let score = 0;
    if (ticker === q) score = 100;
    else if (ticker.startsWith(q)) score = 60 - ticker.length;
    else if (name.startsWith(q)) score = 40;
    else if (name.includes(" " + q) || name.includes(q)) score = 20;
    if (score) scored.push({ cik, ticker, name: title, score });
  }
  scored.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
  const seen = new Set(), out = [];
  for (const s of scored) {
    if (seen.has(s.cik)) continue; // one row per company; the first ticker is the best match
    seen.add(s.cik);
    out.push({ cik: s.cik, ticker: s.ticker, name: s.name });
    if (out.length >= limit) break;
  }
  return out;
}

export const cik10 = (value) => String(value).replace(/\D/g, "").padStart(10, "0");

// ---- Screener on XBRL frames ----

export const SCREEN_FRAMES = {
  revenue: { tags: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"], kind: "duration" },
  netIncome: { tags: ["NetIncomeLoss"], kind: "duration" },
  operatingIncome: { tags: ["OperatingIncomeLoss"], kind: "duration" },
  assets: { tags: ["Assets"], kind: "instant" },
  longTermDebt: { tags: ["LongTermDebtNoncurrent", "LongTermDebt"], kind: "instant" },
  equity: { tags: ["StockholdersEquity"], kind: "instant" },
};

/** The frame period names for a calendar year: CY2025 for durations, CY2025Q4I for year-end instants. */
export const framePeriod = (year, kind) => (kind === "instant" ? "CY" + year + "Q4I" : "CY" + year);

/** A frames response -> Map cik -> {val, end, accn, name, loc}. */
export function reduceFrame(json) {
  const map = new Map();
  for (const d of json?.data || []) {
    if (!Number.isInteger(d.cik) || !isNum(d.val)) continue;
    map.set(d.cik, { val: d.val, end: d.end || null, accn: d.accn || null, name: typeof d.entityName === "string" ? d.entityName.slice(0, 120) : "", loc: typeof d.loc === "string" ? d.loc : null });
  }
  return map;
}

/**
 * frames: { [metric]: { [tag]: { current: Map, previous?: Map } } }, preferring tags in SCREEN_FRAMES order.
 * Returns one row per company with known revenue or net income.
 */
export function buildScreenRows(frames) {
  const pick = (metric, cik, which = "current") => {
    for (const tag of SCREEN_FRAMES[metric].tags) {
      const hit = frames[metric]?.[tag]?.[which]?.get(cik);
      if (hit) return { ...hit, tag };
    }
    return null;
  };
  const ciks = new Set();
  for (const metric of ["revenue", "netIncome"]) for (const byTag of Object.values(frames[metric] || {})) for (const cik of byTag.current?.keys() || []) ciks.add(cik);
  const rows = [];
  for (const cik of ciks) {
    const rev = pick("revenue", cik), ni = pick("netIncome", cik), op = pick("operatingIncome", cik);
    const prevRev = rev ? frames.revenue?.[rev.tag]?.previous?.get(cik) ?? null : null; // same tag only
    const prevNi = frames.netIncome?.NetIncomeLoss?.previous?.get(cik) ?? null;
    const assets = pick("assets", cik), debt = pick("longTermDebt", cik), equity = pick("equity", cik);
    const name = rev?.name || ni?.name || assets?.name || "";
    const div = (a, b) => (a && b && b.val !== 0 ? (a.val / b.val) * 100 : null);
    rows.push({
      cik, name, loc: rev?.loc || ni?.loc || null,
      revenue: rev?.val ?? null, revenueTag: rev?.tag ?? null, revenueEnd: rev?.end ?? null,
      revenueGrowth: rev && prevRev && prevRev.val > 0 ? (rev.val / prevRev.val - 1) * 100 : null,
      netIncome: ni?.val ?? null,
      netIncomeGrowth: ni && prevNi && prevNi.val > 0 ? (ni.val / prevNi.val - 1) * 100 : null,
      netMargin: rev && rev.val > 0 ? div(ni, rev) : null,
      operatingMargin: rev && rev.val > 0 ? div(op, rev) : null,
      assets: assets?.val ?? null,
      longTermDebt: debt?.val ?? null, debtTag: debt?.tag ?? null,
      debtToEquity: debt && equity && equity.val > 0 ? debt.val / equity.val : null,
      accn: rev?.accn || ni?.accn || null,
    });
  }
  return rows;
}

export const SCREEN_SORTS = ["revenue", "revenueGrowth", "netIncome", "netIncomeGrowth", "netMargin", "operatingMargin", "assets", "longTermDebt", "debtToEquity", "name"];

/** Filter and sort. Rows with an unknown sort value always go last, whatever the order. */
export function screen(rows, { sort = "revenue", order = "desc", min = {}, max = {}, query = "", usOnly = true, limit = 50 } = {}) {
  const q = String(query).trim().toUpperCase();
  const filtered = rows.filter((r) => {
    if (usOnly && !(r.loc && r.loc.startsWith("US-"))) return false;
    if (q && !r.name.toUpperCase().includes(q)) return false;
    for (const [k, v] of Object.entries(min)) if (isNum(v) && !(isNum(r[k]) && r[k] >= v)) return false;
    for (const [k, v] of Object.entries(max)) if (isNum(v) && !(isNum(r[k]) && r[k] <= v)) return false;
    return true;
  });
  const dir = order === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    if (sort === "name") return dir * a.name.localeCompare(b.name);
    const x = a[sort], y = b[sort];
    if (!isNum(x) && !isNum(y)) return a.cik - b.cik;
    if (!isNum(x)) return 1;
    if (!isNum(y)) return -1;
    return dir * (x - y) || a.cik - b.cik;
  });
  return { total: filtered.length, rows: filtered.slice(0, limit) };
}
