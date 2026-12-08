// Local site for golden-path browser tests: static files plus the real Netlify
// function handlers, in this process. Pair with installUpstream() so handlers
// never reach a live provider.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));

/** Netlify rewrites from netlify.toml: public path -> function module. */
const FUNCTIONS = {
  "/api/events": "events",
  "/.netlify/functions/events": "events",
  "/api/changes": "changes",
  "/api/countries": "countries",
  "/api/country-risk": "country-risk",
  "/api/provider-health": "provider-health",
  "/api/moving-objects": "moving-objects",
  "/api/sources": "sources",
  "/api/layers": "layers",
  "/api/source-status": "source-status",
};
const PAGES = {
  "/": "/index.html",
  "/sources": "/source-explorer.html",
  "/countries": "/countries.html",
  "/diagnostics": "/diagnostics.html",
  "/globe": "/globe.html",
};
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".wasm": "application/wasm", ".ico": "image/x-icon", ".txt": "text/plain",
  ".xml": "application/xml", ".glb": "model/gltf-binary", ".ktx2": "image/ktx2",
};
const STATIC = /^\/(?:[a-z0-9-]+\.(?:html|css|js|txt|xml|svg|ico|png|webp)|(?:src|vendor|data)\/[A-Za-z0-9_./-]+)$/;

/**
 * @param {{ apiOverride?: (url: URL) => Response | undefined }} [options]
 *   apiOverride lets a test fail or delay one API route.
 * @returns {Promise<{ origin: string, close: () => Promise<void> }>}
 */
export async function startSite(options = {}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = async (/** @type {Response} */ response) => {
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    };
    try {
      const override = options.apiOverride?.(url);
      if (override) return await send(await override);
      const fn = FUNCTIONS[/** @type {keyof typeof FUNCTIONS} */ (url.pathname)];
      if (fn) {
        const handler = (await import(`../../../netlify/functions/${fn}.mjs`)).default;
        return await send(await handler(new Request(`http://127.0.0.1${req.url}`, { method: req.method })));
      }
      const file = PAGES[/** @type {keyof typeof PAGES} */ (url.pathname)] ?? url.pathname;
      if (!STATIC.test(file) || file.includes("..")) return await send(new Response("Not found", { status: 404 }));
      const bytes = await readFile(path.join(root, file));
      res.writeHead(200, { "content-type": TYPES[/** @type {keyof typeof TYPES} */ (path.extname(file))] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(bytes);
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "golden-site-error", message: String(error) }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("golden site: no port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
