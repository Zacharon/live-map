import { COUNTRIES, resolveCountryQuery } from "../../src/data/countries.js";
import { computeCountryRiskScores, scoreDistributionWarnings } from "../../src/risk/country-risk.js";
import { orchestrateProviders } from "../../src/data/providers/orchestrator.js";
import { parseHoursParam } from "../../src/api/request-validation.js";
import { jsonResponse, withPublicApiGuard } from "./lib/response.mjs";

const COUNTRY_SEED = { status: "operational", count: COUNTRIES.length };

export default async (request) => {
  return withPublicApiGuard(request, async () => {
    const url = new URL(request.url);
    const query = resolveCountryQuery(url.searchParams.get("country"));
    // An unknown country is a 404 before any provider is contacted, the same answer /api/countries gives.
    if (query.kind === "unknown") {
      return jsonResponse(null, { status: 404, sourceStatus: { countrySeed: COUNTRY_SEED }, warnings: [`Unknown country ${query.requested}`] });
    }
    const warnings = [];
    // The one clock read for this request: scoring, confidence and trend all use this `now`.
    const now = Date.now();
    const result = await orchestrateProviders({ hours: parseHoursParam(url.searchParams, warnings), now });
    const allScores = computeCountryRiskScores(result.events || [], now, null, result.sourceStatus);
    // Distribution warnings describe the whole ranking, so they are computed before any country filter.
    const distributionWarnings = scoreDistributionWarnings(allScores);
    const scores = query.kind === "country" ? allScores.filter((score) => score.iso3 === query.country.iso3) : allScores;
    return jsonResponse({
      scores,
      distributionWarnings,
      calculatedAt: now,
    }, {
      sourceStatus: {
        countrySeed: COUNTRY_SEED,
        liveEvents: { status: result.systemStatus, count: result.events?.length || 0 },
        ...result.sourceStatus,
      },
      warnings: [...warnings, ...(result.errors || [])],
    });
  });
};
