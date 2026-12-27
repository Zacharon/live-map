import { safeSourceUrl } from "../../src/sources/source-url.js";
import { validCoordinates } from "../../src/events/value-semantics.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_PRODUCTION_URLS = [
  "https://liveworldmap.netlify.app/",
  "https://liveworldmap.netlify.app/api/events",
  "https://liveworldmap.netlify.app/.netlify/functions/events",
];

const JAVASCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);
const BROWSER_FILE_EXTENSIONS = new Set([".html", ".js", ".mjs"]);
const IGNORED_DIRS = new Set([".git", "node_modules", ".netlify"]);
// Gitignored local folders hold backup copies (including vendored Cesium); they never ship.
// .claude holds agent worktrees, which are whole extra checkouts of this repository.
const ROOT_IGNORED_DIRS = new Set(["artifacts", "qa-artifacts", ".wrangler", ".gstack", ".claude", ".playwright-mcp"]);
const CESIUM_PUBLIC_DEFAULT_TOKEN_SHA256 = "cd471a429327b7c79a70b0c7da0af876c4790908a3c3d58fa3c925c501a5c356";
/**
 * A credential written beside its name: FRED_API_KEY = "...", openaiApiKey: "...", "client_secret": "...".
 * Both secret scans use it. Values that start with "golden-fake-" are made up for the golden tests.
 * Not seen: a value without quotes, one built in code, one shorter than 20 characters.
 */
export const CREDENTIAL_ASSIGNMENT = /(?:(?:api|map|anon|role)[_-]?key|(?:api|access|auth)[_-]?token|_token|secret)["'`]?\s*[:=]\s*["'`](?!golden-fake-)[A-Za-z0-9._~+/=-]{20,}["'`]/gi;
const SECRET_PATTERNS = [
  { name: "AWS access key", pattern: /AKIA[0-9A-Z]{16}/g },
  { name: "GitHub token", pattern: /gh[pousr]_[A-Za-z0-9_]{30,}/g },
  { name: "JWT", pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { name: "browser credential assignment", pattern: CREDENTIAL_ASSIGNMENT },
  { name: "URL credential parameter", pattern: /[?&](?:api[_-]?key|token|access_token|secret)=([A-Za-z0-9._~+/=-]{16,})/gi },
];

export function createReporter() {
  const checks = [];
  return {
    pass(name, detail = "") {
      checks.push({ ok: true, name, detail });
    },
    fail(name, detail = "") {
      checks.push({ ok: false, name, detail });
    },
    warn(name, detail = "") {
      checks.push({ ok: true, warn: true, name, detail });
    },
    print(title = "Live Map validation report") {
      console.log(`\n${title}`);
      console.log("=".repeat(title.length));
      for (const check of checks) {
        const prefix = check.ok ? (check.warn ? "WARN" : "PASS") : "FAIL";
        console.log(`${prefix} ${check.name}${check.detail ? ` - ${check.detail}` : ""}`);
      }
      const failed = checks.filter((check) => !check.ok);
      console.log(`\nResult: ${failed.length ? "FAIL" : "PASS"} (${checks.length} checks, ${failed.length} failed)`);
      return failed.length === 0;
    },
    get failed() {
      return checks.filter((check) => !check.ok);
    },
  };
}

export async function findFiles(root, predicate) {
  const output = [];
  async function walk(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (directory === root && ROOT_IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (predicate(fullPath)) {
        output.push(fullPath);
      }
    }
  }
  await walk(root);
  return output.sort();
}

export async function runSyntaxChecks(root, reporter) {
  const files = await findFiles(root, (file) => JAVASCRIPT_EXTENSIONS.has(path.extname(file)));
  const failures = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        await execFileAsync(process.execPath, ["--check", file], { cwd: root });
      } catch (error) {
        failures.push(`${path.relative(root, file)}: ${error.stderr || error.message}`);
      }
    }
  }));
  if (failures.length) {
    reporter.fail("JavaScript syntax", failures.sort().join("\n"));
    return;
  }
  reporter.pass("JavaScript syntax", `${files.length} files checked`);
}

export async function scanBrowserSecrets(root, reporter) {
  const files = await findFiles(root, (file) => {
    const relative = path.relative(root, file).replace(/\\/g, "/");
    if (!BROWSER_FILE_EXTENSIONS.has(path.extname(file))) return false;
    if (relative.startsWith("netlify/functions/")) return false;
    if (relative.startsWith("scripts/")) return false;
    if (relative.startsWith(".codex/")) return false;
    return true;
  });

  const findings = [];
  for (const file of files) {
    const text = await fs.readFile(file, "utf8");
    const relative = path.relative(root, file).replace(/\\/g, "/");
    for (const { name, pattern } of SECRET_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        // Cesium 1.145 ships this public default ion token in both distribution bundles.
        // Match its exact digest, so any added or replaced JWT is still reported.
        if (name === "JWT" && (relative === "vendor/cesium/index.js" || relative === "vendor/cesium/Cesium.js") &&
            createHash("sha256").update(match[0]).digest("hex") === CESIUM_PUBLIC_DEFAULT_TOKEN_SHA256) continue;
        const line = text.slice(0, match.index).split(/\r?\n/).length;
        findings.push(`${path.relative(root, file)}:${line} ${name}`);
      }
    }
  }

  if (findings.length) {
    reporter.fail("Browser-side secret scan", findings.join("; "));
  } else {
    reporter.pass("Browser-side secret scan", `${files.length} browser-served files checked`);
  }
}

export function assertValidUrl(value) {
  return safeSourceUrl(value) !== null;
}

export function validateEventPayload(payload, reporter, options = {}) {
  const maxAgeMs = options.maxAgeMs ?? 20 * 60 * 1000;
  const requireHealthySources = options.requireHealthySources ?? true;
  const label = options.label || "event API";

  if (!payload || typeof payload !== "object") {
    reporter.fail(`${label} response`, "Response is not a JSON object");
    return;
  }

  if (!Array.isArray(payload.events)) {
    reporter.fail(`${label} events`, "`events` must be an array");
    return;
  }

  if (!payload.events.length) {
    reporter.fail(`${label} events`, "No events returned");
  } else {
    reporter.pass(`${label} events`, `${payload.events.length} events returned`);
  }

  const generatedAt = Number(payload.generatedAt);
  if (!Number.isFinite(generatedAt)) {
    reporter.fail(`${label} freshness`, "`generatedAt` is missing or invalid");
  } else {
    const ageMs = Math.abs(Date.now() - generatedAt);
    if (ageMs > maxAgeMs) {
      reporter.fail(`${label} freshness`, `generatedAt is ${Math.round(ageMs / 60000)} minutes from now`);
    } else {
      reporter.pass(`${label} freshness`, `generated ${Math.round(ageMs / 1000)} seconds from now`);
    }
  }

  const hasEvents = payload.events.length > 0;
  const isPartialLiveFeed = payload.mode === "partial-netlify-function" && hasEvents;

  if (isPartialLiveFeed) {
    reporter.warn(`${label} source mode`, `mode=${payload.mode}`);
  } else if (payload.mode === "partial-netlify-function" || payload.mode === "fallback") {
    reporter.fail(`${label} source mode`, `mode=${payload.mode}`);
  } else {
    reporter.pass(`${label} source mode`, payload.mode || "mode not supplied");
  }

  const errors = Array.isArray(payload.errors) ? payload.errors.filter(Boolean) : [];
  if (errors.length) {
    const detail = errors.join("; ");
    if (isPartialLiveFeed) {
      reporter.warn(`${label} provider errors`, detail);
    } else {
      reporter.fail(`${label} provider errors`, detail);
    }
  } else {
    reporter.pass(`${label} provider errors`, "none reported");
  }

  validateSourceStatus(payload.sourceStatus, reporter, label, requireHealthySources && !isPartialLiveFeed);
  validateCoordinates(payload.events, reporter, label);
  validateAttribution(payload.events, reporter, label);
}

export function validateSourceStatus(sourceStatus, reporter, label, requireHealthySources = true) {
  if (!sourceStatus || typeof sourceStatus !== "object" || Array.isArray(sourceStatus)) {
    reporter.fail(`${label} source status`, "`sourceStatus` object is required");
    return;
  }

  const entries = Object.entries(sourceStatus);
  if (!entries.length) {
    reporter.fail(`${label} source status`, "No source statuses returned");
    return;
  }

  const allowedNotOk = new Set(["configuration-required", "disabled"]);
  const failed = entries.filter(([, status]) => status?.ok !== true && !allowedNotOk.has(status?.status));
  if (requireHealthySources && failed.length) {
    reporter.fail(
      `${label} source status`,
      failed.map(([key, status]) => `${key}: ${status?.message || "not ok"}`).join("; ")
    );
  } else {
    reporter.pass(`${label} source status`, `${entries.length} sources reported`);
  }
}

export function validateCoordinates(events, reporter, label) {
  const invalid = [];
  let pairs = 0;
  for (const event of events || []) {
    if (event?.geographic === false) continue;
    pairs++;
    if (!validCoordinates(event?.lat ?? event?.latitude, event?.lon ?? event?.longitude)) {
      invalid.push(event?.id || event?.title || "unknown event");
    }
  }
  if (invalid.length) {
    reporter.fail(`${label} coordinates`, invalid.slice(0, 10).join("; "));
  } else {
    reporter.pass(`${label} coordinates`, `${pairs} valid coordinate pairs`);
  }
}

export function validateAttribution(events, reporter, label) {
  const missing = [];
  for (const event of events || []) {
    const hasName = [event?.sourceName, event?.source, event?.providerName]
      .some(name => typeof name === "string" && name.trim().length > 0);
    if (!hasName || !assertValidUrl(event.sourceUrl || event.providerUrl)) {
      missing.push(event?.id || event?.title || "unknown event");
    }
  }
  if (missing.length) {
    reporter.fail(`${label} attribution`, missing.slice(0, 10).join("; "));
  } else {
    reporter.pass(`${label} attribution`, `${(events || []).length} events include source attribution`);
  }
}

export function collectSourceUrls(payload, limit = 20) {
  const urls = new Set();
  for (const [providerId, source] of Object.entries(payload?.sourceRegistry || {})) {
    const status = payload?.sourceStatus?.[providerId];
    if (status && status.ok !== true) continue;
    if (assertValidUrl(source?.url)) urls.add(source.url);
  }
  for (const event of payload?.events || []) {
    if (assertValidUrl(event.sourceUrl)) urls.add(event.sourceUrl);
    if (assertValidUrl(event.providerUrl)) urls.add(event.providerUrl);
    if (urls.size >= limit) break;
  }
  return [...urls].slice(0, limit);
}

export async function checkUrls(urls, reporter, label = "source URLs", { retryDelayMs = 2000 } = {}) {
  const failures = [];
  const timeouts = [];
  for (const url of urls) {
    let result = await checkUrlOnce(url);
    // A timeout, network error or 5xx/429 from an outside site is often transient; retry once before failing.
    if (result.retryable) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      result = await checkUrlOnce(url);
    }
    // An outside site that is only slow says nothing about Live Map, so a second timeout warns instead of failing.
    if (result.timedOut) timeouts.push(url);
    else if (result.failure) failures.push(`${url} -> ${result.failure}`);
  }

  if (failures.length) {
    reporter.fail(label, failures.join("; "));
  } else if (!timeouts.length) {
    reporter.pass(label, `${urls.length} URLs reachable`);
  }
  if (timeouts.length) {
    reporter.warn(`${label} timeouts`, `Timed out twice, not counted as a failure: ${timeouts.join("; ")}`);
  }
}

async function checkUrlOnce(url) {
  try {
    let response = await fetchWithTimeout(url, { method: "HEAD", redirect: "follow" }, 10000);
    if (response.status === 405 || response.status === 403) {
      response = await fetchWithTimeout(url, { method: "GET", redirect: "follow" }, 10000);
    }
    if (response.ok) return { failure: null, retryable: false, timedOut: false };
    return { failure: String(response.status), retryable: response.status >= 500 || response.status === 429, timedOut: false };
  } catch (error) {
    return { failure: error.message, retryable: true, timedOut: isTimeout(error) };
  }
}

function isTimeout(error) {
  return error?.name === "AbortError" || error?.name === "TimeoutError";
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  // fetch resolves at headers. Keep the deadline alive through body consumption.
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

export async function loadLocalEventPayload(root) {
  const modulePath = path.join(root, "netlify", "functions", "events.mjs");
  const moduleUrl = new URL(`file:///${modulePath.replace(/\\/g, "/")}`);
  const eventsModule = await import(`${moduleUrl.href}?t=${Date.now()}`);
  const handler = eventsModule.default || eventsModule.handler;
  if (typeof handler !== "function") throw new Error("events.mjs does not export a Netlify handler");

  const request = new Request("http://localhost/api/events?hours=168", { method: "GET" });
  const response = await handler(request);
  const status = response.statusCode ?? response.status ?? 200;
  const body = typeof response.text === "function" ? await response.text() : response.body;
  if (status < 200 || status >= 300) throw new Error(`Local event function returned HTTP ${status}: ${body}`);
  return JSON.parse(body);
}
