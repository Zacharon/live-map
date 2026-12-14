import { withPublicApiGuard, jsonResponse } from "./lib/response.mjs";
import { createEventsResponse } from "../../src/api/events-response.js";
import { projectSnapshot } from "../../src/lib/feeds/index.js";
import { sources, groups, readSource, historyGroups } from "../../src/lib/feeds/server.js";

// Supplemental hosted reads require an explicit published data-use basis.
export const hostedFeeds = new Set([
  "faa",
  "donki",
  "firms-open",
  "nws-bulletins",
  "eia-news",
  "federal-register",
]);
export async function impactFeeds(request, local = false) {
  return withPublicApiGuard(request, async () => {
    const group = new URL(request.url).searchParams.get("group");
    if (request.method !== "GET") return jsonResponse(null, { status: 405 });
    if (group === "reports") {
      const res = await createEventsResponse(new Request(new URL("/api/events?hours=24", request.url)), {
        env: process.env,
        refreshMode: "scheduled",
      });
      if (!res.ok) return jsonResponse(null, { status: 503, cacheControl: "no-store" });
      const body = await res.json();
      const sourceStatus = Object.fromEntries(
        Object.entries(body.sourceStatus).map(([k, s]) => [
          k,
          {
            ok: s.ok,
            status: s.status,
            stale: s.stale,
            fetchedAt: s.lastSuccessfulAt ?? null,
            checkedAt: s.lastAttemptedAt,
            next: s.nextScheduledRefreshAt,
            cached: s.cached,
            budget: s.requestBudget,
            count: s.count,
            observations: s.observationCount,
          },
        ]),
      );
      return jsonResponse(projectSnapshot(body), { sourceStatus });
    }
    const history = group === "history";
    if (!history && group !== null && !groups.includes(group)) return jsonResponse(null, { status: 400 });
    if (
      group &&
      group !== "satnogs" &&
      !history &&
      !local &&
      process.env.CELESTRAK_REDISTRIBUTION_REVIEWED !== "true"
    )
      return jsonResponse(
        { events: [] },
        { sourceStatus: { [group]: { status: "review-required", ok: false } } },
      );
    const ids = history
      ? historyGroups
      : group
        ? [group]
        : Object.keys(sources).filter((id) => !groups.includes(id) && !historyGroups.includes(id));
    const events = [],
      sourceStatus = {};
    let elements;
    await Promise.all(
      ids.map(async (id) => {
        if (!local && !groups.includes(id) && !hostedFeeds.has(id)) {
          sourceStatus[id] = { status: "review-required", ok: false };
          return;
        }
        const { value, status, ok, stale, fetchedAt, next, cached } = await readSource(
          id,
          process.env.IMPACT_MIN_TTL_SECONDS,
        );
        sourceStatus[id] = {
          status,
          ok,
          stale,
          fetchedAt,
          next,
          cached,
          count: Array.isArray(value) ? value.length : null,
          ...(id === "satnogs"
            ? {
                attribution: "SatNOGS DB · filtered and reformatted orbital elements",
                sourceUrl: "https://db.satnogs.org/api/tle/",
                license: "CC BY-SA 4.0",
                licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
              }
            : {}),
        };
        if (group && !history) elements = value;
        else for (const row of value || []) events.push({ ...row, provider: id });
      }),
    );
    return jsonResponse(
      { events, elements },
      { sourceStatus, cacheControl: group && !history ? "private, no-store" : "public, max-age=60" },
    );
  });
}
export default (request) => impactFeeds(request);
