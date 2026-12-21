// Golden path "sources", model level: the master source registry honours the
// AGENTS.md source rules, and source filtering is an exact, total predicate filter.
// Run: node tests/golden/sources.model.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import {
  IMPLEMENTATION_STATUSES,
  MASTER_SOURCE_REGISTRY,
  SOURCE_ACCESS_CLASSIFICATIONS,
  SOURCE_DOMAINS,
  SOURCE_QUALITY_TIERS,
  VERIFICATION_STATES,
  filterSources,
  sourceById,
  validateSourceRegistry,
} from "../../src/sources/master-source-registry.js";
import { providerById } from "../../src/data/providers/registry.js";
import { PROVIDER_SOURCE_REGISTRY } from "../../src/data/providers/source-registry.js";
import { createSourcesResponse } from "../../src/api/sources-response.js";

/** @typedef {typeof MASTER_SOURCE_REGISTRY[number]} SourceRecord */
/**
 * Filters the UI and API can send. Each boolean filter takes "true" or "false" and
 * keeps exactly the sources whose field has that value.
 * @typedef {object} SourceFilters
 * @property {string} [q]
 * @property {string} [domain]
 * @property {string} [category]
 * @property {string} [accessMode]
 * @property {string} [status]
 * @property {string} [sourceTier]
 * @property {"true" | "false"} [official]
 * @property {"true" | "false"} [implemented]
 * @property {"true" | "false"} [credentialRequired]
 * @property {"true" | "false"} [legalReviewRequired]
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** @param {unknown} value */
const text = (value) => typeof value === "string" && value.trim().length > 0;
const CATEGORIES = [...new Set(MASTER_SOURCE_REGISTRY.map((source) => source.category))];

// Defaults that source() writes when nobody documented caching or retention.
const UNDOCUMENTED_CACHING = "disabled until terms review";
const UNDOCUMENTED_RETENTION = "do not store raw records until reviewed";

/** AGENTS.md "never mark a source live unless ..." as checkable predicates. */
const LIVE_RULE = {
  /** @param {SourceRecord} source */
  adapterExists: (source) => text(source.adapterId) && providerById(source.adapterId)?.id === source.adapterId && source.implemented === true,
  /** @param {SourceRecord} source */
  termsReviewed: (source) => ISO_DATE.test(String(source.lastTermsReview)) && source.legalReviewRequired === false,
  /** @param {SourceRecord} source */
  attributionImplemented: (source) => text(source.attribution) && text(source.attributionText),
  /** @param {SourceRecord} source */
  cacheAndRetentionDocumented: (source) => text(source.caching) && text(source.retention)
    && source.caching !== UNDOCUMENTED_CACHING && source.retention !== UNDOCUMENTED_RETENTION,
};

/**
 * Independent oracle for one source against one filter set (mirrors the documented
 * search fields: name, description, domain, category, type, best use, source URL).
 * @param {SourceRecord} source @param {SourceFilters} filters
 */
function matches(source, filters) {
  const query = (filters.q ?? "").trim().toLowerCase();
  if (query) {
    const fields = [source.name, source.description, source.domain, source.category, source.type, source.bestUse, source.sourceUrl];
    if (!fields.join(" ").toLowerCase().includes(query)) return false;
  }
  if (filters.domain && source.domain !== filters.domain) return false;
  if (filters.category && source.category !== filters.category) return false;
  if (filters.accessMode && source.accessMode !== filters.accessMode) return false;
  if (filters.status && source.status !== filters.status) return false;
  if (filters.sourceTier && source.sourceTier !== filters.sourceTier) return false;
  for (const key of /** @type {const} */ (["official", "implemented", "credentialRequired", "legalReviewRequired"])) {
    const wanted = filters[key];
    if (wanted === "true" && source[key] !== true) return false;
    if (wanted === "false" && source[key] === true) return false;
  }
  return true;
}

// Queries that hit: fragments of real names and descriptions, in mixed case.
const queryArb = fc.oneof(
  fc.constantFrom(...MASTER_SOURCE_REGISTRY).chain((source) => {
    const haystack = `${source.name} ${source.description}`;
    return fc.tuple(fc.nat(haystack.length - 1), fc.integer({ min: 1, max: 12 }), fc.boolean())
      .map(([start, length, upper]) => {
        const fragment = haystack.slice(start, start + length);
        return upper ? fragment.toUpperCase() : fragment;
      });
  }),
  fc.constantFrom("weather", "NOAA", "acled", "aviation", "rss", "https://", "earthquake"),
  fc.string({ maxLength: 6 }),
);

const allFiltersArb = fc.record({
  q: queryArb,
  domain: fc.constantFrom(...SOURCE_DOMAINS),
  category: fc.constantFrom(...CATEGORIES),
  accessMode: fc.constantFrom(...SOURCE_ACCESS_CLASSIFICATIONS),
  status: fc.constantFrom(...IMPLEMENTATION_STATUSES),
  sourceTier: fc.constantFrom(...SOURCE_QUALITY_TIERS),
  official: fc.constantFrom(/** @type {const} */ ("true"), /** @type {const} */ ("false")),
  implemented: fc.constantFrom(/** @type {const} */ ("true"), /** @type {const} */ ("false")),
  credentialRequired: fc.constantFrom(/** @type {const} */ ("true"), /** @type {const} */ ("false")),
  legalReviewRequired: fc.constantFrom(/** @type {const} */ ("true"), /** @type {const} */ ("false")),
});
const FILTER_KEYS = /** @type {(keyof SourceFilters)[]} */ (["q", "domain", "category", "accessMode", "status", "sourceTier", "official", "implemented", "credentialRequired", "legalReviewRequired"]);
// Zero to three filters at once, so most combinations still match some sources.
/** @type {fc.Arbitrary<SourceFilters>} */
const filtersArb = fc.tuple(allFiltersArb, fc.subarray(FILTER_KEYS, { maxLength: 3 }))
  .map(([all, keys]) => Object.fromEntries(keys.map((key) => [key, all[key]])));

test("every registry source carries the AGENTS.md governance fields", () => {
  assert.ok(MASTER_SOURCE_REGISTRY.length >= 80, "registry should not shrink silently");
  for (const source of MASTER_SOURCE_REGISTRY) {
    const at = `source ${source.id}`;
    assert.ok(SOURCE_ACCESS_CLASSIFICATIONS.includes(source.accessMode), `${at}: access classification`);
    assert.ok(IMPLEMENTATION_STATUSES.includes(source.status), `${at}: implementation status`);
    assert.ok(SOURCE_QUALITY_TIERS.includes(source.sourceTier), `${at}: source tier`);
    assert.ok(VERIFICATION_STATES.includes(source.verificationState), `${at}: verification state`);
    assert.ok(SOURCE_DOMAINS.includes(source.domain), `${at}: domain`);
    assert.equal(new URL(source.sourceUrl).protocol, "https:", `${at}: source URL`);
    assert.ok(text(source.attribution), `${at}: attribution`);
    assert.match(String(source.lastTermsReview), ISO_DATE, `${at}: terms review date`);
    assert.match(String(source.lastTechnicalVerification), ISO_DATE, `${at}: technical verification date`);
    assert.ok(text(source.caching) && text(source.cachePolicy), `${at}: cache guidance`);
    assert.ok(text(source.retention), `${at}: retention guidance`);
    assert.ok(Array.isArray(source.knownLimitations) && source.knownLimitations.every(text), `${at}: limitations list`);
  }
});

test("source ids are unique and the registry validates", () => {
  const ids = MASTER_SOURCE_REGISTRY.map((source) => source.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.equal(sourceById(id)?.id, id);
  assert.deepEqual(validateSourceRegistry(), { valid: true, errors: [] });
});

test("a live source satisfies every part of the live rule", () => {
  const live = MASTER_SOURCE_REGISTRY.filter((source) => source.status === "live");
  assert.ok(live.length > 0, "the registry has live sources to check");
  for (const source of live) {
    for (const [rule, holds] of Object.entries(LIVE_RULE)) assert.ok(holds(source), `${source.id} is live but fails ${rule}`);
    assert.ok(source.knownLimitations.length > 0, `${source.id} is live without stated limitations`);
  }
});

test("every runtime provider status is a known implementation status", () => {
  for (const provider of PROVIDER_SOURCE_REGISTRY) {
    assert.ok(IMPLEMENTATION_STATUSES.includes(provider.status), `provider ${provider.id} has unknown status ${provider.status}`);
  }
});

test("the master registry owns source status: a runtime provider entry never disagrees with it", () => {
  for (const provider of PROVIDER_SOURCE_REGISTRY) {
    const master = sourceById(provider.sourceRegistryId);
    assert.ok(master, `provider ${provider.id} maps to master source ${provider.sourceRegistryId}`);
    if (provider.status === "live") assert.equal(master.status, "live", `provider ${provider.id} is live but master ${master.id} is ${master.status}`);
    assert.equal(provider.status, master.status, `provider ${provider.id} status drifts from master ${master.id}`);
  }
});

test("the live-rule predicates reject a source that breaks any one part", () => {
  const live = /** @type {SourceRecord} */ (MASTER_SOURCE_REGISTRY.find((source) => source.status === "live"));
  /** @type {[keyof typeof LIVE_RULE, Partial<SourceRecord>][]} */
  const breaks = [
    ["adapterExists", { adapterId: null }],
    ["adapterExists", { adapterId: "no-such-adapter" }],
    ["adapterExists", { implemented: false }],
    ["termsReviewed", { lastTermsReview: null }],
    ["termsReviewed", { legalReviewRequired: true }],
    ["attributionImplemented", { attribution: "" }],
    ["cacheAndRetentionDocumented", { caching: UNDOCUMENTED_CACHING }],
    ["cacheAndRetentionDocumented", { retention: UNDOCUMENTED_RETENTION }],
  ];
  for (const [rule, change] of breaks) {
    assert.equal(LIVE_RULE[rule]({ ...live, ...change }), false, `${rule} must reject ${JSON.stringify(change)}`);
  }
});

test("an empty filter returns the whole registry", () => {
  assert.deepEqual(filterSources(MASTER_SOURCE_REGISTRY, {}), MASTER_SOURCE_REGISTRY);
  assert.deepEqual(filterSources(MASTER_SOURCE_REGISTRY, { q: "   " }), MASTER_SOURCE_REGISTRY);
});

test("property: filterSources returns exactly the registry sources that satisfy every given filter", async () => {
  let nonEmpty = 0;
  await fc.assert(fc.property(filtersArb, (filters) => {
    const result = filterSources(MASTER_SOURCE_REGISTRY, filters);
    if (result.length) nonEmpty += 1;
    for (const source of result) assert.ok(MASTER_SOURCE_REGISTRY.includes(source), "result is a registry record");
    for (const source of result) assert.ok(matches(source, filters), `${source.id} violates ${JSON.stringify(filters)}`);
    assert.deepEqual(result.map((source) => source.id), MASTER_SOURCE_REGISTRY.filter((source) => matches(source, filters)).map((source) => source.id));
  }), { numRuns: 400 });
  assert.ok(nonEmpty >= 100, `generator should exercise non-empty results (got ${nonEmpty}/400)`);
});

test("property: adding a filter never widens the result", async () => {
  await fc.assert(fc.property(filtersArb, filtersArb, (base, extra) => {
    const narrow = filterSources(MASTER_SOURCE_REGISTRY, { ...extra, ...base });
    const wide = new Set(filterSources(MASTER_SOURCE_REGISTRY, base).map((source) => source.id));
    for (const source of narrow) assert.ok(wide.has(source.id));
  }), { numRuns: 200 });
});

test("property: a boolean filter and its opposite split the result exactly", async () => {
  /** @type {fc.Arbitrary<"official" | "implemented" | "credentialRequired" | "legalReviewRequired">} */
  const booleanKeyArb = fc.constantFrom("official", "implemented", "credentialRequired", "legalReviewRequired");
  await fc.assert(fc.property(filtersArb, booleanKeyArb, (base, key) => {
    const { [key]: _dropped, ...rest } = base;
    const all = filterSources(MASTER_SOURCE_REGISTRY, rest).map((source) => source.id);
    const yes = filterSources(MASTER_SOURCE_REGISTRY, { ...rest, [key]: "true" }).map((source) => source.id);
    const no = filterSources(MASTER_SOURCE_REGISTRY, { ...rest, [key]: "false" }).map((source) => source.id);
    assert.equal(yes.length + no.length, all.length, `${key}=true and ${key}=false partition ${JSON.stringify(rest)}`);
    assert.deepEqual([...yes, ...no].sort(), [...all].sort());
  }), { numRuns: 200 });
});

test("property: /api/sources filters agree with the model, and a selected source is the only extra", async () => {
  /** @param {SourceFilters & { source?: string }} filters */
  const url = (filters) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) params.set(key === "accessMode" ? "access" : key, value);
    return `http://127.0.0.1/api/sources?${params}`;
  };
  await fc.assert(fc.asyncProperty(
    filtersArb,
    fc.option(fc.constantFrom(...MASTER_SOURCE_REGISTRY.map((source) => source.id)), { nil: undefined }),
    async (filters, selected) => {
      const response = await createSourcesResponse(new Request(url(selected ? { ...filters, source: selected } : filters)));
      assert.equal(response.status, 200);
      /** @type {{ data: { sources: SourceRecord[], selectedSource: SourceRecord | null }, sources: SourceRecord[] }} */
      const body = await response.json();
      const ids = body.data.sources.map((source) => source.id);
      assert.deepEqual(body.sources.map((source) => source.id), ids, "compatibility copy matches data.sources");
      const expected = MASTER_SOURCE_REGISTRY.filter((source) => matches(source, { ...filters, q: (filters.q ?? "").replace(/(?=\p{ASCII})\p{Cc}/gu, " ").trim() })).map((source) => source.id);
      const extra = selected && !expected.includes(selected) ? [selected] : [];
      assert.deepEqual(ids, [...extra, ...expected]);
      assert.equal(body.data.selectedSource?.id, selected);
    },
  ), { numRuns: 60 });
});
