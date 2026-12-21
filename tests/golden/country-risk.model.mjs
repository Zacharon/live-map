// Golden path "country-risk", model level: CII v2 scoring invariants over generated
// event sets with a fixed `now` (docs/CII_V2_METHODOLOGY.md, src/risk/country-risk.js).
// Run: node tests/golden/country-risk.model.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { ciiLevel, computeCountryRiskScores, scoreDistributionWarnings } from "../../src/risk/country-risk.js";
import { COUNTRIES, countryByCode, resolveCountryQuery } from "../../src/data/countries.js";

const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
const DAY = 86_400_000;
const ISO3 = COUNTRIES.map((country) => country.iso3);
const DOMAINS = ["conflict-security", "natural-disaster", "weather", "humanitarian", "technology-cyber", "infrastructure", "finance-markets", "commodity-supply-chain", "major-news"];
const CATEGORIES = ["conflict", "cyber", "earthquake", "flood", "storm", "wildfire", "volcano", "infrastructure", "commodity", "finance", "humanitarian", "other"];
const VERIFICATION = ["primary-confirmed", "corroborated", "reported", "single-source", "observed", "unverified", "disputed", "corrected", "retracted"];
const TIERS = ["tier-1-primary-official", "tier-2-structured-established", "tier-3-reputable-reporting", "tier-4-community-osint", "tier-5-discovery-only"];
/** Block maxima from the methodology: 35 + 45 (18+11+8+8) + 15 + 5. */
const FACTOR_MAXIMA = { structuralBaseline: 35, recentConflict: 18, recentHazards: 11, recentHumanitarian: 8, recentCyberInfrastructure: 8, economicInfrastructureStress: 15, crossDomainEscalation: 5 };

/**
 * @typedef {object} RiskEvent
 * @property {string} id
 * @property {string} provider
 * @property {string} [providerId]
 * @property {string} [incidentId]
 * @property {string} country
 * @property {string} domain
 * @property {string} category
 * @property {number | string | null | undefined} severity
 * @property {string} verificationStatus
 * @property {string} sourceTier
 * @property {number} occurredAt
 * @property {"event" | "observation" | "discovery-lead"} recordKind
 */
/** @typedef {ReturnType<typeof computeCountryRiskScores>[number]} CountryScore */

const knownSeverityArb = fc.oneof(fc.integer({ min: 0, max: 100 }), fc.constantFrom("low", "medium", "high", "critical"));
const unknownSeverityArb = fc.constantFrom(null, undefined, "", "unknown", "toString");

/** @type {fc.Arbitrary<Omit<RiskEvent, "id">>} */
const eventArb = fc.record({
  provider: fc.constant("golden"),
  incidentId: fc.option(fc.constantFrom("inc-1", "inc-2", "inc-3", "inc-4", "inc-5"), { nil: undefined }),
  country: fc.oneof({ weight: 9, arbitrary: fc.constantFrom(...ISO3) }, { weight: 1, arbitrary: fc.constant("Atlantis") }),
  domain: fc.constantFrom(...DOMAINS),
  category: fc.constantFrom(...CATEGORIES),
  severity: fc.oneof({ weight: 4, arbitrary: knownSeverityArb }, { weight: 1, arbitrary: unknownSeverityArb }),
  verificationStatus: fc.constantFrom(...VERIFICATION),
  sourceTier: fc.constantFrom(...TIERS),
  occurredAt: fc.integer({ min: NOW - 60 * DAY, max: NOW + DAY }),
  recordKind: fc.constantFrom(/** @type {const} */ ("event"), /** @type {const} */ ("observation"), /** @type {const} */ ("discovery-lead")),
}, { requiredKeys: ["provider", "country", "domain", "category", "severity", "verificationStatus", "sourceTier", "occurredAt", "recordKind"] });

/** Event lists with unique ids, so only incidentId groups records. */
const eventsArb = fc.array(eventArb, { maxLength: 40 })
  .map((events) => events.map((event, index) => /** @type {RiskEvent} */ ({ ...event, id: `e${index}` })));

const sourceStatusArb = fc.dictionary(fc.constantFrom("usgs", "eonet", "gdacs", "nws-alerts", "cisa-kev"), fc.record({ ok: fc.boolean() }));

/** @param {RiskEvent[]} events @param {string} iso3 */
const scoreFor = (events, iso3) => /** @type {CountryScore} */ (computeCountryRiskScores(events, NOW).find((score) => score.iso3 === iso3));

/** The severity-weighted fields that an unknown or retracted event must not move. */
/** @param {CountryScore} score */
const pressure = (score) => ({ score: score.score, rawScore: score.rawScore, factors: score.factors, level: score.level });

/** @param {number} value */
const percent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;

test("property: every score, confidence and completeness stays within 0-100", async () => {
  await fc.assert(fc.property(eventsArb, sourceStatusArb, (events, sourceStatus) => {
    const scores = computeCountryRiskScores(events, NOW, null, sourceStatus);
    assert.equal(scores.length, COUNTRIES.length);
    assert.equal(new Set(scores.map((score) => score.iso3)).size, COUNTRIES.length);
    for (const score of scores) {
      for (const key of /** @type {const} */ (["score", "rawScore", "previousScore", "confidence", "completeness", "providerCoverage"])) {
        assert.ok(percent(score[key]), `${score.iso3} ${key}=${score[key]}`);
      }
      assert.equal(score.level, ciiLevel(score.score).level);
      assert.equal(score.calculatedAt, NOW);
      assert.deepEqual(score.factors.map((factor) => factor.id), Object.keys(FACTOR_MAXIMA));
      for (const factor of score.factors) {
        assert.equal(factor.weight, FACTOR_MAXIMA[/** @type {keyof typeof FACTOR_MAXIMA} */ (factor.id)]);
        assert.ok(factor.contribution >= 0 && factor.contribution <= factor.weight, `${score.iso3} ${factor.id}`);
        assert.ok(percent(factor.normalizedValue));
      }
    }
    // The scores are a plain array: distribution warnings are computed explicitly by
    // the caller with scoreDistributionWarnings, never carried as a hidden property.
    assert.deepEqual(Object.getOwnPropertyNames(scores), [...scores.keys()].map(String).concat("length"));
    assert.ok(Array.isArray(scoreDistributionWarnings(scores)));
  }), { numRuns: 150 });
});

test("property: the full output depends only on events, now and source status, not the wall clock", async () => {
  const realNow = Date.now;
  await fc.assert(fc.property(eventsArb, sourceStatusArb, fc.integer({ min: -400 * DAY, max: 400 * DAY }), (events, sourceStatus, clockSkew) => {
    const first = computeCountryRiskScores(events, NOW, null, sourceStatus);
    Date.now = () => NOW + clockSkew;
    try {
      const second = computeCountryRiskScores(structuredClone(events), NOW, null, sourceStatus);
      assert.deepEqual(second, first);
    } finally {
      Date.now = realNow;
    }
  }), { numRuns: 100 });
});

test("property: an unknown-severity event changes no severity-weighted factor and counts once", async () => {
  await fc.assert(fc.property(eventsArb, eventArb, unknownSeverityArb, fc.constantFrom(...ISO3), (events, template, severity, iso3) => {
    const unknown = { ...template, id: "golden-unknown", incidentId: "golden-unknown", country: iso3, severity };
    const before = scoreFor(events, iso3);
    const after = scoreFor([...events, unknown], iso3);
    assert.deepEqual(pressure(after), pressure(before));
    assert.equal(after.unknownSeverityEvents, before.unknownSeverityEvents + 1);
    assert.equal(after.activeEvents, before.activeEvents + 1);
  }), { numRuns: 150 });
});

test("property: a retracted event adds zero pressure", async () => {
  await fc.assert(fc.property(eventsArb, eventArb, knownSeverityArb, fc.constantFrom(...ISO3), (events, template, severity, iso3) => {
    const retracted = { ...template, id: "golden-retracted", incidentId: "golden-retracted", country: iso3, severity, verificationStatus: "retracted" };
    assert.deepEqual(pressure(scoreFor([...events, retracted], iso3)), pressure(scoreFor(events, iso3)));
  }), { numRuns: 150 });
});

// Bound: 0 points. Records sharing an incident identity (incidentId, clusterId, or
// provider + provider event id) collapse to the single highest-severity record
// before weighting, so N copies score exactly what the strongest copy scores alone.
test("property: N duplicates of one incident score exactly the incident alone", async () => {
  const identityArb = fc.constantFrom(/** @type {const} */ (["incidentId", "clusterId", "providerId"]));
  await fc.assert(fc.property(
    eventsArb, eventArb, fc.integer({ min: 0, max: 100 }), fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 1, maxLength: 8 }), identityArb, fc.constantFrom(...ISO3), fc.nat(),
    (events, template, strongest, others, identity, iso3, position) => {
      const { incidentId: _ignored, ...plain } = template;
      const identityFields = identity === "incidentId" ? { incidentId: "golden-dup" }
        : identity === "clusterId" ? { clusterId: "golden-dup" }
          : { provider: "golden-dup-provider", providerId: "golden-dup" };
      const incident = { ...plain, ...identityFields, country: iso3, id: "dup-0", severity: strongest };
      const copies = others.map((severity, index) => ({ ...incident, id: `dup-${index + 1}`, severity: Math.min(severity, strongest) }));
      const withCopies = [...copies];
      withCopies.splice(position % (copies.length + 1), 0, incident);
      const alone = scoreFor([...events, incident], iso3);
      const duplicated = scoreFor([...events, ...withCopies], iso3);
      assert.deepEqual(pressure(duplicated), pressure(alone));
      assert.equal(duplicated.activeIncidents, alone.activeIncidents);
    },
  ), { numRuns: 150 });
});

test("property: same events and now give the same pressure, and inputs are not mutated", async () => {
  await fc.assert(fc.property(eventsArb, (events) => {
    const snapshot = structuredClone(events);
    const first = computeCountryRiskScores(events, NOW);
    const second = computeCountryRiskScores(structuredClone(events), NOW);
    assert.deepEqual(first.map(pressure), second.map(pressure));
    assert.deepEqual(first.map((score) => [score.iso3, score.unknownSeverityEvents, score.activeIncidents, score.mostRecentEventAt]),
      second.map((score) => [score.iso3, score.unknownSeverityEvents, score.activeIncidents, score.mostRecentEventAt]));
    assert.deepEqual(events, snapshot);
  }), { numRuns: 100 });
});

test("property: the country resolver matches whole values and never truncates", async () => {
  for (const country of COUNTRIES) {
    for (const value of [country.iso2, country.iso3, country.iso3.toLowerCase(), ` ${country.name} `, country.shortName]) {
      const query = resolveCountryQuery(value);
      assert.equal(query.kind === "country" && query.country.iso3, country.iso3, `${value}`);
    }
  }
  assert.deepEqual(resolveCountryQuery(null), { kind: "all" });
  assert.deepEqual(resolveCountryQuery("  "), { kind: "all" });
  const resolved = resolveCountryQuery("UK");
  assert.equal(resolved.kind === "country" && resolved.country.iso3, "GBR");
  await fc.assert(fc.property(fc.constantFrom(...COUNTRIES), fc.string({ minLength: 1, maxLength: 4 }), (country, suffix) => {
    const value = `${country.iso3}${suffix}`;
    const query = resolveCountryQuery(value);
    const expected = countryByCode(value.trim());
    if (expected) assert.equal(query.kind === "country" && query.country.iso3, expected.iso3, value);
    else assert.equal(query.kind, "unknown", `${JSON.stringify(value)} must not resolve to ${country.iso3}`);
  }), { numRuns: 300 });
});
