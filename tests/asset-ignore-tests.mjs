// The Cloudflare copy serves this whole folder (wrangler.toml, [assets] directory = "."), except what
// .assetsignore names. Checked both ways: nothing private is served, and nothing a page needs is hidden.
//
// Git does the matching, because .assetsignore uses the format of .gitignore.
// Blind spot: this reads the list, not the live site. Wrangler applies it when it uploads.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST = fs.readFileSync(path.join(root, ".assetsignore"), "utf8");

// Every folder at the root is on one of these. A new one fails here until somebody decides.
const PRIVATE_FOLDERS = [".agents", ".claude", ".codex", ".github", "db", "functions", "golden", "netlify", "outputs", "scripts", "tests"];
const SERVED_FOLDERS = ["data", "docs", "src", "vendor"];
const PRIVATE_FILES = [".assetsignore", ".env.example", ".gitattributes", ".gitignore", ".oxlintrc.json", "AGENTS.md", "CLAUDE.md", "netlify.toml", "package-lock.json", "package.json", "wrangler.toml"];

/** The paths that `list` hides. */
function hidden(paths, list = LIST) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "live-map-assets-"));
  try {
    execFileSync("git", ["init", "-q", folder], { stdio: "ignore" });
    fs.writeFileSync(path.join(folder, ".gitignore"), list);
    const result = spawnSync("git", ["-C", folder, "-c", "core.excludesFile=", "check-ignore", "--no-index", "-z", "--stdin"], { input: paths.join("\0"), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.ok(result.status === 0 || result.status === 1, `git check-ignore failed: ${result.stderr}`);
    return result.stdout.split("\0").filter(Boolean);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).split("\0").filter(Boolean);
const top = (file) => file.split("/")[0];

test("Private files are never served", () => {
  const secret = [
    ".git/HEAD", ".git/config", ".git/logs/HEAD", ".env", ".env.local", ".dev.vars", ".npmrc", ".claude/settings.local.json", ".wrangler/state/v3/d1/x.sqlite",
    "node_modules/pg/package.json", "src/node_modules/x/index.js", "prod.local.env", "keys.secrets", "keys.secrets.json", "secrets/key.txt", "data/secrets/key.txt",
    "artifacts/x/shot.png", "qa-artifacts/x.png",
  ];
  assert.deepEqual(hidden(secret), secret);
});

test("Every tracked file is on the side it was put on", () => {
  assert.ok(tracked.length > 500, `only ${tracked.length} tracked files were found`);
  const folders = [...new Set(tracked.filter((file) => file.includes("/")).map(top))];
  const undecided = folders.filter((folder) => !PRIVATE_FOLDERS.includes(folder) && !SERVED_FOLDERS.includes(folder));
  assert.deepEqual(undecided, [], "a new folder: add it to SERVED_FOLDERS if a page loads it, otherwise to PRIVATE_FOLDERS and .assetsignore");

  const page = /\.(?:html|css|js|svg|png|webmanifest|txt|xml|md)$|^LICENSE$/;
  assert.deepEqual(tracked.filter((file) => !file.includes("/") && !PRIVATE_FILES.includes(file) && !page.test(file)), [], "a new root file that is no page file: add it to PRIVATE_FILES and .assetsignore");

  const expected = tracked.filter((file) => (file.includes("/") ? PRIVATE_FOLDERS.includes(top(file)) : PRIVATE_FILES.includes(file)));
  const got = new Set(hidden(tracked));
  assert.deepEqual(expected.filter((file) => !got.has(file)), [], "private, but served");
  assert.deepEqual([...got].filter((file) => !expected.includes(file)), [], "needed by the site, but hidden");
});

test("No page or script the site serves refers to a hidden folder", () => {
  const folders = PRIVATE_FOLDERS.filter((folder) => !folder.startsWith("."));
  const reference = new RegExp(`(?:href|src)=["']/?(?:${folders.join("|")})/|(?:fetch|import|asset|loadJson)\\(\\s*["'\`][./]*(?:${folders.join("|")})/`);
  assert.match('<script src="/tests/x.js">', reference);
  assert.match("fetch('/scripts/x.json')", reference);
  assert.doesNotMatch('<a href="docs/tests/x.md">', reference);
  const served = tracked.filter((file) => /\.(?:html|m?js)$/.test(file) && (file.includes("/") ? top(file) === "src" : true));
  assert.ok(served.length > 100, `only ${served.length} files were read`);
  assert.deepEqual(served.filter((file) => reference.test(fs.readFileSync(path.join(root, file), "utf8"))), []);
});

test("The check notices a list that hides too little or too much", () => {
  assert.deepEqual(hidden([".git/HEAD", "node_modules/pg/package.json"], "/tests/\n"), []);
  assert.deepEqual(hidden(["src/app-controller.js", "index.html"], "/src/\n"), ["src/app-controller.js"]);
  assert.deepEqual(hidden(["src/tests/a.js", "tests/a.js"]), ["tests/a.js"]);
});
