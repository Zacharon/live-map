// One place the workspace asks the server for market data. Widgets that need the same dataset
// share one request. A failed refresh keeps the last good copy and labels it stale.
export function createDataClient({ fetchJson, now = Date.now, ttlMs = 60_000, endpoint = "/api/market-data" }) {
  const cache = new Map();
  const inflight = new Map();
  const keyOf = (dataset, params) => dataset + "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").sort(([a], [b]) => a.localeCompare(b))).toString();

  async function load(dataset, params = {}, { force = false } = {}) {
    const key = keyOf(dataset, params);
    const hit = cache.get(key);
    if (hit && !force && now() - hit.at < ttlMs) return { state: hit.data.stale ? "stale" : "ok", data: hit.data, fetchedAt: hit.at };
    if (inflight.has(key)) return inflight.get(key);
    const url = endpoint + "?" + new URLSearchParams({ dataset, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== "")) }).toString();
    const job = (async () => {
      try {
        const body = await fetchJson(url);
        const data = body?.data;
        if (!data || typeof data !== "object") throw new Error("Unexpected response");
        if (data.disabled) return { state: "needs-setup", data, fetchedAt: now() };
        const state = data.stale ? "stale" : "ok";
        cache.set(key, { at: now(), data });
        return { state, data, fetchedAt: now() };
      } catch (error) {
        const reason = String(error?.message || "request failed").slice(0, 120);
        if (hit) return { state: "stale", data: { ...hit.data, staleReason: "Refresh failed (" + reason + "); showing the copy from " + new Date(hit.at).toISOString().slice(11, 16) + " UTC." }, fetchedAt: hit.at };
        return { state: "failed", error: reason };
      } finally { inflight.delete(key); }
    })();
    inflight.set(key, job);
    return job;
  }
  return { load, clear: () => cache.clear() };
}
