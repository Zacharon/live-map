// Which host serves which address? docs/API_CONTRACTS.md says so, and this checks it against
// netlify.toml and the Cloudflare Worker. A route added to one host only must be written down as such,
// and a page that calls it must cope on the other host.
// Not covered: whether both hosts give the same answer, and addresses a page builds from parts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/worker.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");

/** Files that call an address one host does not serve, with what a visitor sees there. Read by people: only that a line exists is checked. */
const PAGE_COPES = {
  "src/agent/providers.js /api/agent": "the assistant says the server route is not reachable on this host",
  "src/countries-app.js /api/country-risk": "the Countries page says that the scores are unavailable",
  "src/app-controller.js /api/moving-objects": "the tracking line says that positions are not available on this copy of the site",
  "src/push/site.js /api/push": "pages on Netlify call the Worker's own address",
};

const HOSTS = { "Netlify": ["netlify"], "Cloudflare": ["cloudflare"], "Netlify + Cloudflare": ["netlify", "cloudflare"] };

/** @param {string} markdown */
function contractRoutes(markdown) {
  const routes = new Map();
  for (const [, address, runtime] of markdown.matchAll(/^\| `(\/api\/[\w/-]+)[^`]*` \| ([^|]+?) \|/gm)) {
    if (!HOSTS[runtime]) throw Error(`${address}: "${runtime}" is not one of ${Object.keys(HOSTS).join(", ")}`);
    if (routes.has(address)) throw Error(`${address} has two rows`);
    routes.set(address, HOSTS[runtime]);
  }
  return routes;
}

/** @param {string} toml */
function netlifyRoutes(toml) {
  const routes = new Map();
  for (const block of toml.split("[[redirects]]").slice(1)) {
    const from = block.match(/^\s*from\s*=\s*"(\/api\/[^"]+)"/m)?.[1];
    if (from && from !== "/api/*") routes.set(from, block.match(/^\s*to\s*=\s*"\/\.netlify\/functions\/([\w-]+)"/m)?.[1]);
  }
  return routes;
}

/** DELETE is refused by every route, so asking does no work. Only a route that is missing answers "not-found". */
async function workerServes(address) {
  const env = { ASSETS: { fetch: async () => new Response("asset") } };
  const response = await worker.fetch(new Request(`https://worker.test${address}`, { method: "DELETE" }), env);
  return !(response.status === 404 && (await response.json()).error === "not-found");
}

/** @param {string} source */
const calledIn = (source) => [...source.matchAll(/["'`]((?:\/api|\/\.netlify\/functions)\/[\w-]+(?:\/[\w-]+)*)/g)].map((match) => match[1]);

function problems({ contract, netlify, cloudflare, calls, copes }) {
  const found = [];
  const served = { netlify, cloudflare };
  for (const [host, routes] of Object.entries(served)) {
    for (const address of routes) if (!contract.get(address)?.includes(host)) found.push(`${address} is served by ${host}, but docs/API_CONTRACTS.md does not say so`);
    for (const [address, hosts] of contract) if (hosts.includes(host) && !routes.has(address)) found.push(`${address} should be served by ${host}, but is not`);
  }
  for (const call of calls) {
    const [file, address] = call.split(" ");
    if (!contract.has(address)) found.push(`${file} calls ${address}, which docs/API_CONTRACTS.md does not list for any host`);
    else if (contract.get(address).length < 2 && !copes[call]) found.push(`${file} calls ${address}, which only ${contract.get(address)[0]} serves`);
  }
  for (const call of Object.keys(copes)) if (!calls.has(call) || contract.get(call.split(" ")[1])?.length !== 1) found.push(`${call} no longer needs its line in PAGE_COPES`);
  return found;
}

test("both hosts serve the addresses that the contract names", async (t) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("This test must not use the network"); };
  t.after(() => { globalThis.fetch = realFetch; });

  const contract = contractRoutes(read("docs/API_CONTRACTS.md"));
  const redirects = netlifyRoutes(read("netlify.toml"));
  const functions = fs.readdirSync(path.join(root, "netlify/functions")).filter((file) => file.endsWith(".mjs")).map((file) => file.slice(0, -4));
  assert.deepEqual([...redirects.values()].toSorted(), functions.toSorted(), "every Netlify function has one address, and every address a function");

  const asked = new Set([...contract.keys(), ...redirects.keys(), ...calledIn(read("src/worker.js"))]);
  asked.delete("/api/"); // the Worker's own "starts with /api/"
  const cloudflare = new Set();
  for (const address of asked) if (await workerServes(address)) cloudflare.add(address);

  const inSrc = fs.readdirSync(path.join(root, "src"), { recursive: true }).map((file) => `src/${String(file).replaceAll("\\", "/")}`);
  const pages = [...fs.readdirSync(root).filter((file) => /\.(html|js)$/.test(file)), ...inSrc.filter((file) => file.endsWith(".js"))]
    .filter((file) => file !== "src/worker.js" && !file.startsWith("src/api/"));
  const calls = new Set(pages.flatMap((file) => calledIn(read(file)).map((address) => `${file} ${address}`)));
  assert.ok(pages.length > 200 && calls.size > 10 && contract.size > 20 && cloudflare.size > 10, "the check must find files, calls and routes");

  assert.deepEqual(problems({ contract, netlify: new Set(redirects.keys()), cloudflare, calls, copes: PAGE_COPES }), []);
});

/** What Netlify does with an /api/ address that no rule names: the last /api rule, which must be the only one with a star. */
function fallback(toml) {
  const rules = toml.split("[[redirects]]").slice(1).map((block) => Object.fromEntries([...block.matchAll(/^\s*(from|to|status)\s*=\s*"?([^"\n]+)"?/gm)].map((match) => [match[1], match[2]])));
  const api = rules.filter((rule) => rule.from.startsWith("/api/"));
  assert.equal(api.findIndex((rule) => rule.from.includes("*")), api.length - 1, "the first rule that matches wins, so /api/* stays last");
  return api.at(-1);
}

test("an unknown address under /api/ is a JSON 404 on both hosts", async () => {
  const rule = fallback(read("netlify.toml"));
  assert.deepEqual(rule, { from: "/api/*", to: "/data/api-not-found.json", status: "404" });
  const worked = await worker.fetch(new Request("https://worker.test/api/no-such-address"), { ASSETS: { fetch: async () => new Response("asset") } });
  assert.equal(worked.status, 404);
  assert.equal(JSON.parse(read(rule.to.slice(1))).error, (await worked.json()).error);

  const one = '[[redirects]]\n  from = "/api/x"\n  to = "/x"\n  status = 200\n';
  const star = '[[redirects]]\n  from = "/api/*"\n  to = "/y.json"\n  status = 404\n';
  assert.equal(fallback(`${one}${star}[[redirects]]\n  from = "/*"\n  to = "/z"\n  status = 200\n`).to, "/y.json");
  assert.throws(() => fallback(star + one), /stays last/);
  assert.throws(() => fallback(one), /stays last/);
});

test("the check sees a forgotten host, and accepts what is written down", () => {
  const contract = contractRoutes("| `/api/both?month=YYYY-MM` | Netlify + Cloudflare | `GET` | x |\n| `/api/one` | Netlify | `GET` | x |\n| `/.netlify/functions/both` | Netlify direct | `GET` | x |\n");
  assert.deepEqual([...contract.keys()], ["/api/both", "/api/one"]);
  const good = { contract, netlify: new Set(["/api/both", "/api/one"]), cloudflare: new Set(["/api/both"]), calls: new Set(["a.js /api/both", "a.js /api/one"]), copes: { "a.js /api/one": "says so" } };
  assert.deepEqual(problems(good), []);
  assert.deepEqual(problems({ ...good, calls: new Set(["a.js /api/both"]), copes: {} }), [], "a route on one host is fine when no page calls it");

  assert.match(problems({ ...good, cloudflare: new Set() }).join(), /\/api\/both should be served by cloudflare/);
  assert.match(problems({ ...good, netlify: new Set([...good.netlify, "/api/new"]) }).join(), /\/api\/new is served by netlify, but/);
  assert.match(problems({ ...good, copes: {} }).join(), /a\.js calls \/api\/one, which only netlify serves/);
  assert.match(problems({ ...good, calls: new Set([...good.calls, "b.js /api/one"]) }).join(), /b\.js calls \/api\/one, which only/, "a second page needs its own line");
  for (const address of ["/api/typo", "/.netlify/functions/both"]) {
    assert.match(problems({ ...good, calls: new Set([...good.calls, `b.js ${address}`]) }).join(), new RegExp(`b\\.js calls ${address}, which`));
  }
  assert.match(problems({ ...good, copes: { ...good.copes, "a.js /api/both": "old" } }).join(), /\/api\/both no longer needs its line/);
  assert.throws(() => contractRoutes("| `/api/x` | Somewhere | `GET` | x |"), /not one of/);
  assert.throws(() => contractRoutes("| `/api/x` | Netlify | `GET` | x |\n| `/api/x?y=1` | Cloudflare | `GET` | x |"), /two rows/);

  const toml = "[[redirects]]\r\n  from = \"/api/x\"\r\n  to = \"/.netlify/functions/x\"\r\n[[redirects]]\r\n  from = \"/globe\"\r\n  to = \"/globe.html\"\r\n";
  assert.deepEqual([...netlifyRoutes(toml.replaceAll("\r\n", "\n"))], [["/api/x", "x"]]);
  assert.deepEqual(calledIn("fetch(`/api/alerts/test?t=1`); import '../api/file.js'; // /api/comment"), ["/api/alerts/test"]);
  assert.deepEqual(calledIn("'/api/v2_map/a1' + \"/.netlify/functions/events\""), ["/api/v2_map/a1", "/.netlify/functions/events"]);
});
