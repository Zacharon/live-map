import { withSecurityHeaders } from "./security-headers.js";
import { withBriefOption } from "./api/events-brief.js";
import { guardApiRequest } from "./api/rate-limit.js";

function installCloudflareEnv(env) {
  if (!env || typeof env !== "object") return;
  const currentProcess = globalThis.process || {};
  globalThis.process = {
    ...currentProcess,
    env: {
      ...currentProcess.env,
      ...env,
    },
  };
}

function jsonResponse(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: {
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

async function eventsResponse(request, env) {
  installCloudflareEnv(env);
  const { createEventsResponse } = await import("./api/events-response.js");
  return withBriefOption(request, await createEventsResponse(request, {
    env,
    runtimeMode: "cloudflare-workers",
  }));
}

async function sourcesResponse(request) {
  const { createSourcesResponse } = await import("./api/sources-response.js");
  return createSourcesResponse(request);
}

async function providerHealthResponse(request, env) {
  installCloudflareEnv(env);
  const { createProviderHealthResponse } = await import("./api/provider-health-response.js");
  return createProviderHealthResponse(request, {
    env,
    runtimeMode: "cloudflare-workers",
  });
}

function assetAliasRequest(request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  return new Request(url, request);
}

export default {
  async scheduled(controller, env) {
    // The timer runs every minute for the alerts. Collecting stays at every five.
    if (new Date(controller.scheduledTime).getUTCMinutes() % 5 === 0) {
      const { enqueueDueUsgs } = await import("./ingestion/worker-handlers.js");
      await enqueueDueUsgs(controller, env);
    }
    if (env.PUSH_DB) {
      const { runAlerts } = await import("./push/run.js");
      const { pushStore } = await import("./push/store.js");
      await runAlerts(pushStore(env.PUSH_DB), { scheduledTime: controller.scheduledTime });
    }
  },
  async queue(batch, env) {
    const { consumeUsgsJobs } = await import("./ingestion/worker-handlers.js");
    return consumeUsgsJobs(batch, env);
  },
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      const guardResponse = guardApiRequest(request, env);
      if (guardResponse) return guardResponse;
    }

    if (url.pathname === "/api/events") {
      return eventsResponse(request, env);
    }

    if (url.pathname === "/api/changes") {
      const { createChangesResponse } = await import("./api/changes-response.js");
      return createChangesResponse(request, { env });
    }

    if (url.pathname === "/api/sources") {
      return sourcesResponse(request);
    }

    if (url.pathname === "/api/provider-health") {
      return providerHealthResponse(request, env);
    }

    if (url.pathname === "/api/country-pack") {
      const { createCountryPackResponse } = await import("./api/country-pack-response.js");
      return createCountryPackResponse(request);
    }

    if (url.pathname === "/api/news" || url.pathname === "/api/history") {
      const { createHistoryResponse, createNewsResponse } = await import("./api/feeds-response.js");
      return url.pathname === "/api/news" ? createNewsResponse(request) : createHistoryResponse(request);
    }

    if (url.pathname === "/api/push") {
      const { createPushResponse } = await import("./api/push-response.js");
      return createPushResponse(request, env);
    }

    if (url.pathname === "/api/mcp") {
      const { createMcpResponse } = await import("./api/mcp-response.js");
      return createMcpResponse(request, {
        env,
        events: (path) => eventsResponse(new Request(new URL(path, url)), env),
        asset: async (path) => (await env.ASSETS.fetch(new Request(new URL(path, url)))).json(),
      });
    }

    if (url.pathname === "/api/weather") {
      const { createWeatherResponse } = await import("./api/weather-response.js");
      return createWeatherResponse(request);
    }

    if (url.pathname === "/api/market-data") {
      const { createMarketDataResponse } = await import("./api/market-data-response.js");
      return createMarketDataResponse(request, { env });
    }

    if (url.pathname === "/api/live-desk") {
      const { createLiveDeskResponse } = await import("./api/live-desk-response.js");
      return createLiveDeskResponse(request);
    }

    if (url.pathname === "/api/orbit-catalog") {
      const { createOrbitCatalogResponse } = await import("./api/orbit-catalog-response.js");
      return createOrbitCatalogResponse(request);
    }

    if (url.pathname === "/api/forecast") {
      const { createForecastResponse } = await import("./api/forecast-response.js");
      return createForecastResponse(request);
    }

    if (url.pathname === "/api/traffic") {
      const { createTrafficResponse } = await import("./api/traffic-response.js");
      return createTrafficResponse(request);
    }

    if (url.pathname === "/api/research") {
      const { createResearchResponse } = await import("./api/research-response.js");
      return createResearchResponse(request, {
        env,
        context: { ip: request.headers.get("cf-connecting-ip") || "" },
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse(
        {
          error: "not-found",
          message: "API route not implemented on Cloudflare yet",
        },
        404
      );
    }

    if (url.pathname === "/sources") {
      return withSecurityHeaders(await env.ASSETS.fetch(assetAliasRequest(request, "/source-explorer.html")), url.pathname);
    }

    return withSecurityHeaders(await env.ASSETS.fetch(request), url.pathname);
  },
};
