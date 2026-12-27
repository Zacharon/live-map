// The browser-secret scan skips agent worktrees and browser-tool output at the
// repository root, and nothing else. Tokens are assembled at run time so this
// file never contains a string the scan itself would flag.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createReporter, scanBrowserSecrets } from "../scripts/lib/live-map-checks.mjs";

const plantedJwt = ["eyJ" + "hbGciOiJIUzI1NiJ9", "c".repeat(24), "s".repeat(24)].join(".");
const plantedAssignment = `const api${"_"}key = "${"k".repeat(32)}";`;

async function scan(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), "live-map-secret-scan-"));
  try {
    for (const [relative, text] of Object.entries(files)) {
      const target = path.join(root, relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    const reporter = createReporter();
    await scanBrowserSecrets(root, reporter);
    return reporter.failed.map((check) => check.detail.replace(/\\/g, "/")).join("; ");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const clean = "export const ok = true;\n";

// A token in a real browser path is still reported.
assert.match(await scan({ "src/app.js": `export const t = "${plantedJwt}";\n` }), /src\/app\.js:1 JWT/);
assert.match(await scan({ "index.html": `<script>${plantedAssignment}</script>\n` }), /index\.html:1 browser credential assignment/);

// The Cesium exemption is for one exact public token, not for the file.
assert.match(await scan({ "vendor/cesium/index.js": `const t = "${plantedJwt}";\n` }), /vendor\/cesium\/index\.js:1 JWT/);

// Root-level agent worktrees and browser-tool output are not part of the site.
assert.equal(await scan({
  "src/app.js": clean,
  ".claude/worktrees/agent-x/vendor/cesium/index.js": `const t = "${plantedJwt}";\n`,
  ".claude/worktrees/agent-x/src/app.js": `${plantedAssignment}\n`,
  ".playwright-mcp/page.js": `const t = "${plantedJwt}";\n`,
}), "");

// The skip is by root folder name only: the same names deeper in the tree are scanned.
assert.match(await scan({ "src/.claude/leak.js": `const t = "${plantedJwt}";\n` }), /src\/\.claude\/leak\.js:1 JWT/);
assert.match(await scan({ "src/.playwright-mcp/leak.js": `const t = "${plantedJwt}";\n` }), /src\/\.playwright-mcp\/leak\.js:1 JWT/);

// This project's own names, and the ways they are written. Each value is made at run time.
const value = "v".repeat(32);
const LEAKS = [
  ...["FRED_API_KEY", "ANTHROPIC_API_KEY", "ACLED_ACCESS_TOKEN", "GFW_API_TOKEN", "OPENSKY_CLIENT_SECRET", "NASA_FIRMS_MAP_KEY", "SUPABASE_SERVICE_ROLE_KEY", "CLOUDFLARE_RADAR_TOKEN"].map((name) => `const ${name} = "${value}";`),
  `const openaiApiKey = '${value}';`,
  `{ "fred_api_key": "${value}" }`,
];
const HARMLESS = [
  "const FRED_API_KEY = env.FRED_API_KEY;",
  'const FRED_API_KEY = "";',
  'const FRED_API_KEY = "your-key-here";',
  `const secretary = "${value}";`,
  `const monkey = "${value}";`,
  `const OPENSKY_CLIENT_SECRET = "golden-fake-${value}";`,
];
for (const text of LEAKS) assert.match(await scan({ "src/app.js": text }), /browser credential assignment/, text.replace(value, "..."));
for (const text of HARMLESS) assert.equal(await scan({ "src/app.js": text }), "", text);

// The scan of the whole repository reads every tracked file, not only what a browser gets.
async function repoScan(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), "live-map-repo-scan-"));
  try {
    for (const [name, text] of Object.entries(files)) await writeFile(path.join(root, name), text);
    for (const step of [["init", "-q"], ["add", "."]]) assert.equal(spawnSync("git", step, { cwd: root }).status, 0, `git ${step[0]}`);
    const script = path.resolve(import.meta.dirname, "../scripts/repo-secret-scan.mjs");
    const { status, stdout, stderr } = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
    return { status, text: stdout + stderr };
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const [leaky, harmless] = await Promise.all([
  repoScan(Object.fromEntries(LEAKS.map((text, index) => [`leak-${index}.md`, text]))),
  repoScan(Object.fromEntries(HARMLESS.map((text, index) => [`fine-${index}.md`, text]))),
]);
assert.equal(leaky.status, 1);
LEAKS.forEach((_, index) => assert.match(leaky.text, new RegExp(`leak-${index}\\.md:1 provider token assignment`)));
assert.doesNotMatch(leaky.text, new RegExp(value), "a value is never printed");
assert.deepEqual([harmless.status, harmless.text.trim()], [0, "Repo secret scan passed."]);

console.log("secret-scan-tests: ok");
