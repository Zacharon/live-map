// The browser-secret scan skips agent worktrees and browser-tool output at the
// repository root, and nothing else. Tokens are assembled at run time so this
// file never contains a string the scan itself would flag.
import assert from "node:assert/strict";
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

console.log("secret-scan-tests: ok");
