function env(name) {
  return globalThis.process?.env?.[name] || "";
}

export function gfwConfigured() {
  return String(env("GFW_ENABLED")).toLowerCase() === "true" && env("GFW_API_TOKEN");
}

export function gfwStatus(reason = "Global Fishing Watch API token is not configured.") {
  return {
    providerId: "global-fishing-watch",
    status: "configuration-required",
    ok: false,
    message: reason,
    coverage: "Ocean activity analysis; not a complete real-time AIS feed.",
    delay: "Availability and delay depend on the selected GFW endpoint and authorization.",
    nextRefreshAfterMs: 120000,
  };
}

export async function fetchGfwVessels() {
  if (!gfwConfigured()) return { objects: [], status: gfwStatus(), warnings: ["Vessel activity is not configured."], truncated: false };
  return {
    objects: [],
    status: { ...gfwStatus("GFW endpoint activation requires a documented endpoint-specific review."), status: "configuration-required" },
    warnings: ["Global Fishing Watch boundary is present, but no endpoint is activated until authorization and attribution requirements are documented."],
    truncated: false,
  };
}
