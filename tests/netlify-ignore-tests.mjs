// scripts/netlify-ignore.mjs decides whether Netlify builds a commit.
// Exit 0 skips the build, exit 1 runs it. Every doubtful case must build.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLIC_DOCS, decideBuild, isNonSitePath } from "../scripts/lib/netlify-ignore-rules.mjs";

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
for (const name of fs.readdirSync(root)) if (/\.(html|js)$/.test(name)) served.push(path.join(root, name));
(function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(js|mjs|html)$/.test(entry.name)) served.push(full);
  }
})(path.join(root, "src"));
for (const file of served) {
  for (const match of fs.readFileSync(file, "utf8").matchAll(/["'`]\/?(docs\/[A-Za-z0-9_./-]+\.(?:md|html))/g)) linked.add(match[1]);
}
assert.ok(linked.size >= 4, "expected to find the known doc links");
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
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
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
