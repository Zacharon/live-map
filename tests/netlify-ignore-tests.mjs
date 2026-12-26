// scripts/netlify-ignore.mjs decides whether Netlify builds a commit.
// Exit 0 skips the build, exit 1 runs it. Every doubtful case must build.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLIC_DOCS, decideBuild, isNonSitePath, onlyDevToolsChanged } from "../scripts/lib/netlify-ignore-rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "netlify-ignore.mjs");
const A = "a".repeat(40);
const B = "b".repeat(40);
const decide = (changedFiles, cachedRef = A, commitRef = B) => decideBuild({ cachedRef, commitRef, changedFiles });

// Docs, tests, CI and tooling only: skip.
assert.equal(decide(["docs/LAST_30_DAYS.md", "docs/NEXT_TASK_QUEUE.md"]).skip, true);
assert.equal(decide(["tests/run-tests.mjs"]).skip, true);
assert.equal(decide([".github/workflows/validate.yml", ".github/dependabot.yml"]).skip, true);
assert.equal(decide(["README.md", "AGENTS.md", "ROADMAP.md", ".gitignore", ".env.example"]).skip, true);
assert.equal(decide(["scripts/live-map-validator.mjs", "scripts/lib/live-map-checks.mjs"]).skip, true);
assert.equal(decide(["artifacts/x/shot.png", "outputs/log.txt", ".claude/settings.json", ".codex/skills/x/SKILL.md"]).skip, true);
assert.equal(decide([".agents/skills/verify-live-map/SKILL.md", "golden/paths.json", ".oxlintrc.json", ".assetsignore"]).skip, true);

// Anything a page or function loads: build.
for (const file of [
  "index.html", "globe.html", "404.html", "app.js", "styles.css", "sensor.css", "favicon.svg",
  "robots.txt", "sitemap.xml", "llms.txt", "LICENSE",
  "src/app-controller.js", "src/artifacts/event-artifacts.js", "src/data/providers/rss-feed.js",
  "vendor/cesium/Cesium.js", "vendor/fonts/overpass-latin-700-normal.woff2",
  "netlify/functions/events.mjs", "netlify/functions/lib/response.mjs", "netlify.toml",
  "_redirects", "_headers", "package.json", "package-lock.json",
  "data/countries.json", "db/migrations/001.sql", "functions/api/events.js", "wrangler.toml",
  ".gitattributes", "scripts/netlify-ignore.mjs", "scripts/lib/netlify-ignore-rules.mjs", "some-new-folder/file.js", "new-root-file",
]) {
  assert.equal(decide([file]).skip, false, `${file} must build`);
  assert.equal(isNonSitePath(file), false, `${file} is a site path`);
}

// package.json and package-lock.json: skip only when nothing the site installs has changed.
const packages = (change = () => {}) => {
  const devDependencies = { oxlint: "1.0.0" };
  const dependencies = { pg: "^8.0.0" };
  const state = {
    manifest: { name: "x", type: "module", scripts: { lint: "oxlint" }, dependencies, devDependencies },
    lock: { name: "x", lockfileVersion: 3, packages: {
      "": { name: "x", dependencies, devDependencies },
      "node_modules/pg": { version: "8.0.0" },
      "node_modules/oxlint": { version: "1.0.0", dev: true },
      "node_modules/both": { version: "1.0.0", devOptional: true },
    } },
  };
  const copy = JSON.parse(JSON.stringify(state));
  change(copy);
  return copy;
};
const devOnly = (change) => onlyDevToolsChanged(packages(), packages(change));
for (const [what, change] of Object.entries({
  "a newer development tool": ({ manifest, lock }) => { manifest.devDependencies.oxlint = "1.1.0"; lock.packages[""].devDependencies.oxlint = "1.1.0"; lock.packages["node_modules/oxlint"].version = "1.1.0"; },
  "a new development tool": ({ manifest, lock }) => { manifest.devDependencies.tool = "1.0.0"; lock.packages["node_modules/tool"] = { version: "1.0.0", dev: true }; },
  "a removed development tool": ({ manifest, lock }) => { delete manifest.devDependencies.oxlint; delete lock.packages["node_modules/oxlint"]; },
  "a script that only people and CI run": ({ manifest }) => { manifest.scripts.golden = "node scripts/golden.mjs"; },
})) assert.equal(devOnly(change), true, `${what}: skip`);
for (const [what, change] of Object.entries({
  "a newer site package": ({ lock }) => { lock.packages["node_modules/pg"].version = "8.0.1"; },
  "a new range for a site package": ({ manifest }) => { manifest.dependencies.pg = "^9.0.0"; },
  "a new site package": ({ manifest, lock }) => { manifest.dependencies.y = "1.0.0"; lock.packages["node_modules/y"] = { version: "1.0.0" }; },
  "a development tool that the site now uses": ({ lock }) => { delete lock.packages["node_modules/oxlint"].dev; },
  "a removed site package": ({ lock }) => { delete lock.packages["node_modules/pg"]; },
  "a package that is only partly a development tool": ({ lock }) => { lock.packages["node_modules/both"].version = "1.0.1"; },
  "a script that npm runs during an install": ({ manifest }) => { manifest.scripts.postinstall = "node x.mjs"; },
  "a build script": ({ manifest }) => { manifest.scripts.build = "node x.mjs"; },
  "another setting": ({ manifest }) => { manifest.type = "commonjs"; },
  "an override": ({ manifest }) => { manifest.overrides = { pg: "8.0.0" }; },
  "another lock format": ({ lock }) => { lock.lockfileVersion = 2; },
  "a lock without packages": ({ lock }) => { delete lock.packages; },
})) assert.equal(devOnly(change), false, `${what}: build`);
assert.equal(onlyDevToolsChanged(null, packages()), false);
assert.equal(onlyDevToolsChanged(packages(), null), false);
const withPackages = (changedFiles, devToolsOnly) => decideBuild({ cachedRef: A, commitRef: B, changedFiles, devToolsOnly }).skip;
assert.equal(withPackages(["package.json", "package-lock.json", "docs/A.md"], true), true);
assert.equal(withPackages(["package.json", "package-lock.json"], false), false);
assert.equal(withPackages(["package.json", "src/config.js"], true), false);
assert.equal(withPackages(["nested/package.json"], true), false);

// Docs the site links to still build.
for (const file of PUBLIC_DOCS) assert.equal(decide([file]).skip, false, `${file} must build`);

// One site file among many docs: build.
assert.equal(decide(["docs/A.md", "tests/a.mjs", "src/config.js", "README.md"]).skip, false);
assert.match(decide(["docs/A.md", "src/config.js"]).reason, /src\/config\.js/);

// Empty, unreadable or odd input: build.
assert.equal(decide([]).skip, false);
assert.equal(decide(null).skip, false);
assert.equal(decide(undefined).skip, false);
assert.equal(decideBuild().skip, false);
assert.equal(decide(["docs/A.md"], "", B).skip, false);
assert.equal(decide(["docs/A.md"], A, "").skip, false);
assert.equal(decide(["docs/A.md"], A, A).skip, false);
assert.equal(decide(["docs/A.md"], "--output=x", B).skip, false);
assert.equal(decide(["docs/A.md"], "main", B).skip, false);
assert.equal(decide(["docs/../index.html"]).skip, false);
assert.equal(decide(["/docs/A.md"]).skip, false);
assert.equal(decide(["docs/A.md", ""]).skip, false);
assert.equal(decide(["docs/A.md", 7]).skip, false);
assert.equal(decide(["nested/README.md"]).skip, false);
assert.equal(decide(["src/docs/notes.md"]).skip, false);
assert.equal(isNonSitePath("docs\\LAST_30_DAYS.md"), true);

// Every doc a page or browser module links to is on the build list, and exists.
const linked = new Set();
const served = [];
const functions = [];
for (const name of fs.readdirSync(root)) if (/\.(html|js)$/.test(name)) served.push(path.join(root, name));
function walk(directory, found) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (/\.(js|mjs|html)$/.test(entry.name)) found.push(full);
  }
}
walk(path.join(root, "src"), served);
for (const folder of ["netlify", "functions"]) walk(path.join(root, folder), functions);
// The package rule holds only while the site itself uses no development package.
const devPackages = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).devDependencies);
const devImports = (text) => devPackages.filter((name) => new RegExp(`(?:from|import|require)\\s*\\(?\\s*["'\`]${name}(?:/[^"'\`]*)?["'\`]`).test(text));
assert.ok(devPackages.length > 0 && served.length > 300 && functions.length > 10, `${devPackages.length} development packages, ${served.length} site files and ${functions.length} functions were found`);
assert.deepEqual(devImports(`import * as x from "${devPackages[0]}";`), [devPackages[0]]);
assert.deepEqual(devImports(`await import("${devPackages[0]}/sub")`), [devPackages[0]]);
for (const file of served) {
  const text = fs.readFileSync(file, "utf8");
  assert.deepEqual(devImports(text), [], `${path.relative(root, file)} uses a development package, so a change to that package must build`);
  for (const match of text.matchAll(/["'`]\/?(docs\/[A-Za-z0-9_./-]+\.(?:md|html))/g)) linked.add(match[1]);
}
assert.ok(linked.size >= 4, "expected to find the known doc links");
for (const file of functions) assert.deepEqual(devImports(fs.readFileSync(file, "utf8")), [], `${path.relative(root, file)} uses a development package, so a change to that package must build`);
for (const doc of linked) assert.ok(PUBLIC_DOCS.includes(doc), `${doc} is linked from the site; add it to PUBLIC_DOCS in scripts/lib/netlify-ignore-rules.mjs`);
for (const doc of PUBLIC_DOCS) assert.ok(fs.existsSync(path.join(root, doc)), `${doc} is listed in PUBLIC_DOCS but does not exist`);

// netlify.toml runs the script and keeps the publish and functions folders.
const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8").replace(/\r\n/g, "\n");
const build = toml.slice(toml.indexOf("[build]"), toml.indexOf("[functions]"));
assert.match(build, /^\s*publish = "\."$/m);
assert.match(build, /^\s*functions = "netlify\/functions"$/m);
assert.match(build, /^\s*ignore = "node \.\/scripts\/netlify-ignore\.mjs"$/m);

// The command itself, against a throwaway repository: exit 0 skips, exit 1 builds.
const repo = fs.mkdtempSync(path.join(os.tmpdir(), "live-map-netlify-ignore-"));
try {
  // An empty hooks folder, so the commit hooks of this computer neither slow nor change the test.
  const git = (...args) => execFileSync("git", ["-c", `core.hooksPath=${path.join(repo, ".git", "no-hooks")}`, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = (files, message) => {
    for (const [relative, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, relative)), { recursive: true });
      fs.writeFileSync(path.join(repo, relative), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  const base = commit({ "index.html": "<p>1</p>\n", "docs/NOTES.md": "one\n", "tests/a.mjs": "1;\n" }, "base");
  const docsOnly = commit({ "docs/NOTES.md": "two\n", "tests/a.mjs": "2;\n", "README.md": "hi\n" }, "docs and tests");
  const siteChange = commit({ "docs/NOTES.md": "three\n", "src/app.js": "export {};\n" }, "docs and src");
  git("mv", "index.html", "docs/index.html");
  git("commit", "-q", "-m", "move a page into docs");
  const movedOut = git("rev-parse", "HEAD");

  const manifest = (tool, site) => ({ "package.json": JSON.stringify({ name: "x", dependencies: { pg: site }, devDependencies: { oxlint: tool } }), "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { pg: site }, devDependencies: { oxlint: tool } }, "node_modules/pg": { version: site }, "node_modules/oxlint": { version: tool, dev: true } } }) });
  const firstPackages = commit(manifest("1.0.0", "8.0.0"), "packages");
  const newerTool = commit(manifest("1.1.0", "8.0.0"), "a newer development tool");
  const newerSite = commit(manifest("1.1.0", "8.0.1"), "a newer site package");
  const brokenPackages = commit({ "package.json": "{" }, "package.json that cannot be read");

  const run = (cachedRef, commitRef) => {
    const env = { ...process.env };
    delete env.CACHED_COMMIT_REF;
    delete env.COMMIT_REF;
    if (cachedRef !== undefined) env.CACHED_COMMIT_REF = cachedRef;
    if (commitRef !== undefined) env.COMMIT_REF = commitRef;
    const result = spawnSync(process.execPath, [script], { cwd: repo, env, encoding: "utf8" });
    return { status: result.status, out: result.stdout };
  };

  assert.equal(run(base, docsOnly).status, 0, "docs and tests only: skip");
  assert.match(run(base, docsOnly).out, /skipping build/);
  assert.equal(run(base, siteChange).status, 1, "a skipped commit followed by a site change: build");
  assert.equal(run(docsOnly, siteChange).status, 1, "site change: build");
  assert.equal(run(siteChange, movedOut).status, 1, "a page moved out of the site: build");
  assert.equal(run(firstPackages, newerTool).status, 0, "only a development tool changed: skip");
  assert.equal(run(firstPackages, newerSite).status, 1, "a skipped tool update followed by a site package: build");
  assert.equal(run(newerSite, brokenPackages).status, 1, "package.json cannot be read: build");
  assert.equal(run(base, base).status, 1, "same commit (build without cache): build");
  assert.equal(run(undefined, docsOnly).status, 1, "no previous commit: build");
  assert.equal(run(base, undefined).status, 1, "no current commit: build");
  assert.equal(run("", "").status, 1, "empty refs: build");
  assert.equal(run("0".repeat(40), docsOnly).status, 1, "previous commit not in the clone: build");
  assert.equal(run("--help", docsOnly).status, 1, "not a commit id: build");
  assert.equal(spawnSync(process.execPath, [script], { cwd: os.tmpdir(), env: { ...process.env, CACHED_COMMIT_REF: base, COMMIT_REF: docsOnly }, encoding: "utf8" }).status, 1, "git cannot read the commits: build");

  // Run through a path that is not the real one (a directory link), as a build host may.
  const link = path.join(repo, "linked-scripts");
  let linkCreated = false;
  try {
    fs.symlinkSync(path.join(root, "scripts"), link, "junction");
    linkCreated = true;
  } catch {
    // Links are not always permitted locally; the direct runs above still cover the command.
  }
  if (linkCreated) {
    const viaLink = (cachedRef, commitRef) => spawnSync(process.execPath, [path.join(link, "netlify-ignore.mjs")], { cwd: repo, env: { ...process.env, CACHED_COMMIT_REF: cachedRef, COMMIT_REF: commitRef }, encoding: "utf8" }).status;
    assert.equal(viaLink(docsOnly, siteChange), 1, "site change through a linked path: build");
    assert.equal(viaLink(base, docsOnly), 0, "docs only through a linked path: skip");
    fs.rmSync(link, { recursive: true, force: true });
  }
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}

// The command leaves 0 only on a positive skip decision: it starts from "build".
const entry = fs.readFileSync(script, "utf8");
assert.ok(entry.indexOf("process.exitCode = 1;") < entry.indexOf("import("), "the command must default to building before it loads the rules");

console.log("netlify-ignore-tests: ok");
