// SEC Form 4 (statement of changes in beneficial ownership): what was filed, nothing more.
// The parser reads the EDGAR ownership XML (ownershipDocument) for the few elements shown. It reads
// text values only; the page escapes every value again when it renders it.
// Transaction codes are the SEC's list, https://www.sec.gov/edgar/searchedgar/ownershipformcodes.html
// (read 2026-12-17), shortened only where the SEC text is cut off.

export const TRANSACTION_CODES = {
  P: "Open market or private purchase of the security",
  S: "Open market or private sale of the security",
  V: "Transaction voluntarily reported earlier than required",
  A: "Grant, award or other acquisition under Rule 16b-3(d)",
  D: "Disposition to the issuer under Rule 16b-3(e)",
  F: "Payment of exercise price or tax liability by delivering or withholding securities",
  I: "Discretionary transaction under Rule 16b-3(f)",
  M: "Exercise or conversion of a derivative security exempted under Rule 16b-3",
  C: "Conversion of a derivative security",
  E: "Expiration of a short derivative position",
  H: "Expiration or cancellation of a long derivative position with value received",
  O: "Exercise of an out-of-the-money derivative security",
  X: "Exercise of an in-the-money or at-the-money derivative security",
  G: "Bona fide gift",
  L: "Small acquisition under Rule 16a-6",
  W: "Acquisition or disposition by will or the laws of descent and distribution",
  Z: "Deposit into or withdrawal from a voting trust",
  J: "Other acquisition or disposition (described in the filing's footnotes)",
  K: "Transaction in an equity swap or similar instrument",
  U: "Disposition under a tender of shares in a change of control",
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
function decode(raw) {
  return String(raw).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

/** Inner text of every <tag>...</tag> element (not nested in itself). */
function elements(xml, tag) {
  const out = [];
  const open = new RegExp("<" + tag + "(?:\\s[^>]*)?>", "g");
  for (let match = open.exec(xml); match; match = open.exec(xml)) {
    if (/\/\s*>$/.test(match[0])) continue;
    const close = xml.indexOf("</" + tag + ">", open.lastIndex);
    if (close < 0) break;
    out.push(xml.slice(open.lastIndex, close));
    open.lastIndex = close;
  }
  return out;
}
// Drops every tag in one pass. Splitting on "<" means none can be left over, whole or broken.
const withoutTags = (raw, gap = "") => raw.split("<").map((part, i) => {
  if (!i) return part;
  const end = part.indexOf(">");
  return end < 0 ? "" : part.slice(end + 1);
}).join(gap);
const first = (xml, tag) => elements(xml, tag)[0] ?? null;
/** Text of <tag>, or of <tag><value>…</value></tag>, trimmed and decoded, or null. */
function text(xml, tag) {
  const inner = xml === null ? null : first(xml, tag);
  if (inner === null) return null;
  const value = first(inner, "value");
  const raw = withoutTags((value ?? inner).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
  return raw ? decode(raw).slice(0, 200) : null;
}
const num = (v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const flag = (v) => v === "1" || v === "true";

/** Parses one Form 4 ownershipDocument. Returns null when it is not one. */
export function parseForm4(xml) {
  const doc = first(String(xml || ""), "ownershipDocument");
  if (doc === null) return null;
  const owners = elements(doc, "reportingOwner").map((o) => {
    const rel = first(o, "reportingOwnerRelationship") ?? "";
    const roles = [];
    if (flag(text(rel, "isDirector"))) roles.push("Director");
    if (flag(text(rel, "isOfficer"))) roles.push(text(rel, "officerTitle") || "Officer");
    if (flag(text(rel, "isTenPercentOwner"))) roles.push("10% owner");
    if (flag(text(rel, "isOther"))) roles.push(text(rel, "otherText") || "Other");
    return { name: text(o, "rptOwnerName"), cik: text(o, "rptOwnerCik"), roles };
  });
  const footnotes = Object.fromEntries([...doc.matchAll(/<footnote\s+id="([\w-]{1,12})"\s*>([\s\S]*?)<\/footnote>/g)].slice(0, 40)
    .map((m) => [m[1], decode(withoutTags(m[2], " ").replace(/\s+/g, " ").trim()).slice(0, 400)]));
  const tx = (block, derivative) => {
    const code = text(block, "transactionCode");
    const shares = num(text(block, "transactionShares"));
    const price = num(text(block, "transactionPricePerShare"));
    return {
      derivative,
      security: text(block, "securityTitle"),
      date: text(block, "transactionDate"),
      code,
      codeMeaning: code ? TRANSACTION_CODES[code] ?? "Code not in the SEC list" : "No code",
      shares,
      price,
      // Reported value: shares x reported price, when both were filed. Not a market value.
      value: shares !== null && price !== null ? shares * price : null,
      acquiredDisposed: text(block, "transactionAcquiredDisposedCode"),
      ownedAfter: num(text(block, "sharesOwnedFollowingTransaction")),
      ownership: text(block, "directOrIndirectOwnership"),
      exercisePrice: derivative ? num(text(block, "conversionOrExercisePrice")) : null,
      footnoteIds: [...block.matchAll(/<footnoteId\s+id="([^"]+)"/g)].map((m) => m[1]).slice(0, 6),
    };
  };
  return {
    documentType: text(doc, "documentType"),
    periodOfReport: text(doc, "periodOfReport"),
    issuer: { cik: text(doc, "issuerCik"), name: text(doc, "issuerName"), symbol: text(doc, "issuerTradingSymbol") },
    owners,
    // The filer's own box: transactions made under a Rule 10b5-1 trading plan. Reported as checked, not interpreted.
    rule10b51: flag(text(doc, "aff10b5One")),
    transactions: [
      ...elements(doc, "nonDerivativeTransaction").map((b) => tx(b, false)),
      ...elements(doc, "derivativeTransaction").map((b) => tx(b, true)),
    ],
    footnotes,
  };
}

/** Raw XML path for a Form 4 primary document ("xslF345X06/form4.xml" is the rendered copy of "form4.xml"). */
export function form4XmlUrl(cik, accn, primaryDocument) {
  const file = String(primaryDocument || "").replace(/^xsl[^/]*\//, "");
  if (!/^[\w.-]+\.xml$/i.test(file) || !/^\d{10}-\d{2}-\d{6}$/.test(String(accn))) return null;
  return "https://www.sec.gov/Archives/edgar/data/" + String(Number(cik)) + "/" + accn.replace(/-/g, "") + "/" + file;
}

/** Form 4 and 4/A entries from a submissions document, newest first. */
export function form4Entries(submissions, limit = 10) {
  const r = submissions?.filings?.recent;
  if (!r?.form) return [];
  const out = [];
  for (let i = 0; i < r.form.length && out.length < limit; i++) {
    if (r.form[i] !== "4" && r.form[i] !== "4/A") continue;
    out.push({ form: r.form[i], accn: r.accessionNumber[i], filed: r.filingDate[i], reportDate: r.reportDate?.[i] || null, primaryDocument: r.primaryDocument[i] });
  }
  return out;
}
