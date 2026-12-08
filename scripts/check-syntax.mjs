#!/usr/bin/env node
// Syntax-checks every tracked JavaScript file outside vendor/ with `node --check`.
// Replaces the hand-maintained list that used to live in package.json.
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.js", "*.mjs"], { encoding: "utf8" })
  .split("\n").filter((file) => file && !file.startsWith("vendor/") && existsSync(file));

/** @type {{ file: string, message: string }[]} */
const failures = [];
const queue = [...files];
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  for (let file = queue.shift(); file; file = queue.shift()) {
    try {
      await run(process.execPath, ["--check", file]);
    } catch (error) {
      failures.push({ file, message: String(/** @type {{ stderr?: string }} */ (error).stderr ?? error) });
    }
  }
}));

for (const failure of failures) console.error(`FAIL ${failure.file}\n${failure.message}`);
console.log(`Syntax check: ${files.length - failures.length}/${files.length} files OK.`);
process.exit(failures.length ? 1 : 0);
