#!/usr/bin/env node
// Golden path guard. Usage:
//   node scripts/golden.mjs check              registry is complete and the drift lock matches
//   node scripts/golden.mjs affected [--base REF | --files a,b] [--run]
//                                              which paths a change touches (and run their proofs)
//   node scripts/golden.mjs run <id...|all>    run a path's e2e test, tests and model
//   node scripts/golden.mjs unguarded          runtime files no golden path reaches
//   node scripts/golden.mjs relock <id...>     re-prove a path's model, then re-pin its modelled files
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** @typedef {{ kind: "tla" | "property", file: string, models: string[] }} Model */
/** @typedef {{ id: string, name: string, entry: string[], state: string, owners: string[], e2e: string, tests: string[], model: Model }} GoldenPath */
/** @typedef {{ core: string[], paths: GoldenPath[] }} Registry */

const root = path.resolve(import.meta.dirname, "..");
const registryFile = path.join(root, "golden", "paths.json");
const lockFile = path.join(root, "golden", "specs.lock.json");
/** @type {Registry} */
const registry = JSON.parse(readFileSync(registryFile, "utf8"));

/** @param {string[]} args */
const git = (...args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw Error(`Git ${args.join(" ")} failed: ${result.error ?? result.stderr.trim()}`);
  return result.stdout.split("\n").filter(Boolean);
};

/** @param {string} glob */
function globRegex(glob) {
  const body = glob.split("**").map((part) => part.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
  return new RegExp(`^${body}$`);
}
/** @param {string} file @param {string[]} globs */
const matchesAny = (file, globs) => globs.some((glob) => globRegex(glob).test(file));

// Tracked and untracked files that exist in the working tree (a deleted file is not a file).
const files = () => [...new Set([...git("ls-files"), ...git("ls-files", "--others", "--exclude-standard")])].filter((file) => existsSync(path.join(root, file)));
/** @param {string} file */
const hashFile = (file) => createHash("sha256").update(readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n")).digest("hex");
/** @returns {Record<string, Record<string, string>>} */
const readLock = () => (existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, "utf8")) : {});

// Relative imports, re-exports, dynamic imports with a literal specifier, and
// <script src> in pages. Template-string imports are not followed, so files
// loaded that way must be owners themselves (the netlify functions are).
const LINK = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?["']([^"']+)["']/gi;
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*["']([^"'\n]+)["']|<script[^>]*\bsrc=["']([^"']+)["']/g;

/** @param {string} from @param {string} specifier */
function resolveImport(from, specifier) {
  if (/^[a-z]+:|^\/\//i.test(specifier)) return null;
  // In JS a bare specifier is a package; in HTML `src="app.js"` is relative to the page.
  if (!/^[./]/.test(specifier) && !/\.(?:html|css)$/.test(from)) return null;
  const base = specifier.startsWith("/") ? specifier.slice(1) : path.posix.join(path.posix.dirname(from), specifier);
  return path.posix.normalize(base.split(/[?#]/)[0]);
}

/**
 * Every tracked file a path reaches: its owners, tests and model, plus what they import.
 * @param {GoldenPath} p @param {Set<string>} tracked
 */
function reach(p, tracked) {
  const seen = new Set();
  const queue = [...tracked].filter((file) => matchesAny(file, p.owners));
  queue.push(p.e2e, ...p.tests, p.model.file);
  while (queue.length) {
    const file = /** @type {string} */ (queue.pop());
    if (seen.has(file) || !tracked.has(file)) continue;
    seen.add(file);
    if (!/\.(?:m?js|html|css)$/.test(file)) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    const patterns = file.endsWith(".html") ? [IMPORT, LINK] : file.endsWith(".css") ? [CSS_IMPORT] : [IMPORT];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        const target = resolveImport(file, match[1] ?? match[2]);
        if (target && !seen.has(target)) queue.push(target);
      }
    }
  }
  return seen;
}

/** @param {string} id */
function pathById(id) {
  const found = registry.paths.find((p) => p.id === id);
  if (!found) throw Error(`Unknown golden path "${id}". Known: ${registry.paths.map((p) => p.id).join(", ")}`);
  return found;
}

function check() {
  const tracked = files();
  const lock = readLock();
  /** @type {string[]} */
  const problems = [];
  const ids = new Set();
  for (const p of registry.paths) {
    if (ids.has(p.id)) problems.push(`${p.id}: duplicate id. Fix: give each path a unique id in golden/paths.json.`);
    ids.add(p.id);
    for (const owner of p.owners) {
      if (!tracked.some((file) => globRegex(owner).test(file))) problems.push(`${p.id}: owner "${owner}" matches no file. Fix: correct or remove it in golden/paths.json.`);
    }
    for (const file of [p.e2e, ...p.tests, p.model.file]) {
      if (!existsSync(path.join(root, file))) problems.push(`${p.id}: missing ${file}. Fix: write it, or correct the path in golden/paths.json.`);
    }
    for (const file of p.model.models) {
      if (!matchesAny(file, p.owners)) problems.push(`${p.id}: modelled file ${file} is not an owner. Fix: add it to owners.`);
      if (!existsSync(path.join(root, file))) { problems.push(`${p.id}: modelled file ${file} does not exist.`); continue; }
      const pinned = lock[p.id]?.[file];
      if (pinned !== hashFile(file)) {
        problems.push(`${p.id}: ${file} changed since its model (${p.model.file}) was last proven. Fix: update the model if behaviour changed, then run \`npm run golden:relock -- ${p.id}\`.`);
      }
    }
  }
  for (const id of Object.keys(lock)) if (!ids.has(id)) problems.push(`specs.lock.json: stale entry "${id}". Fix: run \`npm run golden:relock -- <id>\` for current paths.`);
  if (problems.length) {
    console.error(`Golden path check failed (${problems.length}):\n- ${problems.join("\n- ")}`);
    return false;
  }
  console.log(`Golden path check passed: ${registry.paths.length} paths, drift lock matches.`);
  return true;
}

/** @param {string} base */
function changedFiles(base) {
  return [...new Set([
    ...git("diff", "--no-renames", "--name-only", `${base}...HEAD`),
    ...git("diff", "--no-renames", "--name-only", "HEAD"),
    ...git("ls-files", "--others", "--exclude-standard"),
  ])];
}

/** @param {string} base @param {string[] | null} given */
function affected(base, given = null) {
  const changed = given ?? changedFiles(base);
  const tracked = new Set(files());
  // A removed dependency cannot be traversed in the current import graph.
  const all = changed.some((file) => matchesAny(file, registry.core)
    || (!given && !tracked.has(file) && /\.(?:m?js|css|html)$/.test(file)));
  const paths = all ? registry.paths : registry.paths.filter((p) => {
    const reached = reach(p, tracked);
    return changed.some((file) => reached.has(file) || matchesAny(file, p.owners));
  });
  return { all, paths, changed };
}

// Runtime files no golden path reaches: candidates to delete, or to bring under a path.
function unguarded() {
  const tracked = new Set(files());
  const reached = new Set(registry.paths.flatMap((p) => [...reach(p, tracked)]));
  return [...tracked].filter((file) => /^(?:src|netlify\/functions|functions)\/.*\.m?js$|^[^/]+\.html$/.test(file) && !reached.has(file)).sort();
}

/** @param {string} label @param {string[]} command @returns {Promise<boolean>} */
function step(label, command) {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(process.execPath, command, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 240_000 }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr}`;
      // Skipped or todo tests are a bypass: a golden proof either runs or fails.
      const skipped = /^(?:ℹ|#) (?:skipped|todo) [1-9]/m.test(output);
      const ok = !error && !skipped;
      console.log(`${ok ? "PASS" : "FAIL"} ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      if (!ok) {
        if (error?.killed || typeof error?.code === "string") console.error(`${label} did not finish: ${error.code ?? "stopped after 240 s"}`);
        console.error(output.split("\n").slice(-80).join("\n"));
        if (skipped) console.error(`Fix: ${label} skipped or marked tests todo. Golden proofs must run: remove the skip or delete the test.`);
      }
      resolve(ok);
    });
  });
}

/** @param {GoldenPath} p */
function proveModel(p) {
  return p.model.kind === "tla"
    ? step(`${p.id} model ${p.model.file}`, ["scripts/golden-tlc.mjs", path.basename(p.model.file, ".tla")])
    : step(`${p.id} model ${p.model.file}`, [p.model.file]);
}

// Every step has its own process, port, browser profile and temporary folder, so they can run side by side.
const STEPS_AT_ONCE = Math.max(1, Math.min(4, process.env.CI ? os.availableParallelism() : Math.floor(os.availableParallelism() / 4)));

/** @param {GoldenPath[]} paths */
async function run(paths) {
  for (const p of paths) console.log(`== ${p.id}: ${p.name}`);
  const waiting = paths.flatMap((p) => [
    () => step(`${p.id} e2e ${p.e2e}`, [p.e2e]),
    ...p.tests.map((test) => () => step(`${p.id} ${test}`, [test])),
    () => proveModel(p),
  ]);
  const total = waiting.length;
  let passed = 0;
  await Promise.all(Array.from({ length: STEPS_AT_ONCE }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) if (await next()) passed++;
  }));
  console.log(`${passed} of ${total} steps passed.`);
  return passed === total;
}

/** @param {GoldenPath[]} paths */
async function relock(paths) {
  const lock = readLock();
  for (const p of paths) {
    if (!(await proveModel(p)) || !(await step(`${p.id} e2e ${p.e2e}`, [p.e2e]))) {
      console.error(`Not relocked: ${p.id}. Its model or e2e test fails.`);
      return false;
    }
    lock[p.id] = Object.fromEntries(p.model.models.map((file) => [file, hashFile(file)]));
  }
  const ordered = Object.fromEntries(registry.paths.filter((p) => lock[p.id]).map((p) => [p.id, lock[p.id]]));
  writeFileSync(lockFile, `${JSON.stringify(ordered, null, 2)}\n`);
  console.log(`Relocked: ${paths.map((p) => p.id).join(", ")}`);
  return true;
}

function defaultBase() {
  if (process.env.GITHUB_BASE_REF) return `origin/${process.env.GITHUB_BASE_REF}`;
  return git("for-each-ref", "--format=%(refname)", "refs/remotes/origin/main").includes("refs/remotes/origin/main") ? "origin/main" : "HEAD";
}

const [command = "check", ...rest] = process.argv.slice(2);
const flag = (/** @type {string} */ name) => rest.includes(name);
const baseIndex = rest.indexOf("--base");
const base = baseIndex >= 0 ? rest[baseIndex + 1] ?? defaultBase() : defaultBase();
const filesIndex = rest.indexOf("--files");
const given = filesIndex >= 0 ? (rest[filesIndex + 1] ?? "").split(",").filter(Boolean) : null;
const named = rest.filter((arg, i) => !arg.startsWith("--") && rest[i - 1] !== "--base" && rest[i - 1] !== "--files");
const selected = () => {
  if (!named.length) throw Error(`Name a golden path or pass "all" to ${command}.`);
  return named.includes("all") ? registry.paths : named.map(pathById);
};

/** @type {Record<string, () => boolean | Promise<boolean>>} */
const commands = {
  check,
  affected: () => {
    const result = affected(base, given);
    console.log(result.paths.length
      ? `Affected golden paths${result.all ? " (core file changed: all)" : ""}: ${result.paths.map((p) => p.id).join(", ")}`
      : `No golden path touched by ${result.changed.length} changed file(s).`);
    return flag("--run") ? check() && run(result.paths) : true;
  },
  unguarded: () => {
    const list = unguarded();
    console.log(list.length ? `${list.length} runtime file(s) no golden path reaches:\n${list.join("\n")}` : "Every runtime file is reached by a golden path.");
    return true;
  },
  run: () => run(selected()),
  relock: () => relock(selected()),
};
const handler = commands[command];
if (!handler) {
  console.error(`Unknown command "${command}". Use: ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
process.exit((await handler()) ? 0 : 1);
