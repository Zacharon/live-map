// Human-reviewed discovery only. Never follow a candidate or execute site text.
import { boundedText } from "../src/lib/feeds/server.js";
import { safeSourceUrl } from "../src/sources/source-url.js";
const roots = [
  "https://developers.cloudflare.com",
  "https://www.weather.gov",
  "https://www.usgs.gov",
  "https://www.eia.gov",
];
async function inspect(origin, path) {
  try {
    const response = await fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "LiveMap/PublisherDirectory" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { path, status: response.status };
    }
    const body = await boundedText(response, 1048576);
    if (path !== "/")
      return {
        path,
        status: response.status,
        available: /text\/(?:plain|markdown)/i.test(response.headers.get("content-type")),
      };
    const feeds = [];
    for (const [tag] of body.matchAll(/<link\b[^>]+>/gi)) {
      if (
        !/\brel=["']alternate["']/i.test(tag) ||
        !/application\/(?:rss\+xml|atom\+xml|feed\+json)/i.test(tag)
      )
        continue;
      const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
      if (!href) continue;
      const url = safeSourceUrl(new URL(href, origin).href);
      if (url?.startsWith("https://")) feeds.push(url.slice(0, 350));
    }
    return { path, status: response.status, feeds: feeds.slice(0, 12) };
  } catch {
    return { path, status: "unavailable" };
  }
}
for (const origin of roots)
  console.log(
    JSON.stringify({
      origin,
      checks: await Promise.all(["/", "/llms.txt", "/AGENTS.md"].map((p) => inspect(origin, p))),
    }),
  );
