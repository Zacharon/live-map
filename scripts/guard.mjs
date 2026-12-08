#!/usr/bin/env node
// Bypass guard. CI runs this on every change; it fails when a check is
// switched off instead of satisfied. Each failure names its fix.
//   node scripts/guard.mjs [--base REF]
// Rules (docs/adr/0004-unbypassable-checks.md):
//   1. No lint or type disable comments anywhere outside vendor/.
//   2. No skipped, focused or todo tests.
//   3. No bypass flags in package.json scripts or CI workflows.
//   4. The lint script runs the checked-in config, with no extra flags.
//   5. A change to a guard file needs the owner's `guard-approved` label.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

/** @param {string[]} args */
const git = (...args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw Error(`Git ${args.join(" ")} failed: ${result.error ?? result.stderr.trim()}`);
  return result.stdout.split("\n").filter(Boolean);
};
/** @param {string} file */
const read = (file) => readFileSync(path.join(root, file), "utf8");

// Joined at run time so this file does not trip its own rule.
const word = (/** @type {string[]} */ ...parts) => parts.join("");
const DISABLE = new RegExp([
  word("eslint", "-disable"), word("oxlint", "-disable"), word("@ts", "-ignore"), word("@ts", "-nocheck"),
  word("@ts", "-expect-error"), word("ast-grep", "-ignore"), word("c8", " ignore"), word("istanbul", " ignore"),
  word("jscpd", ":ignore"), word("knip", "-ignore"),
].join("|"));
const SKIPPED_TEST = /\b(?:test|it|describe|suite)\.(?:skip|only|todo)\s*\(|\b[tc]\.(?:skip|todo)\s*\(|\{\s*(?:skip|only|todo)\s*:\s*(?:true|["'`])|--test-only|--test-skip-pattern/;
const BYPASS_FLAG = /--no-verify|continue-on-error:\s*true|\|\|\s*(?:true|exit 0|:)\b|--max-warnings|--deny-warnings=false|--ignore-scripts=false|--test-skip-pattern/;

const GUARD_FILES = [
  /^\.oxlintrc\.json$/, /^scripts\/guard\.mjs$/, /^scripts\/golden[^/]*\.mjs$/, /^scripts\/check-syntax\.mjs$/,
  /^golden\//, /^tests\/golden\//, /^\.github\//, /^package\.json$/, /^docs\/adr\//,
];

const tracked = [...new Set([...git("ls-files"), ...git("ls-files", "--others", "--exclude-standard")])]
  .filter((file) => !file.startsWith("vendor/") && !file.startsWith("node_modules/") && existsSync(path.join(root, file)));
const code = tracked.filter((file) => /\.(?:m?js|html)$/.test(file));
const tests = code.filter((file) => file.startsWith("tests/") || /test/i.test(path.basename(file)));

/** @type {string[]} */
const problems = [];
/** @param {string[]} files @param {RegExp} pattern @param {string} fix */
function scan(files, pattern, fix) {
  for (const file of files) {
    read(file).split(/\r?\n/).forEach((line, index) => {
      if (pattern.test(line)) problems.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}\n  Fix: ${fix}`);
    });
  }
}

scan(code, DISABLE, "satisfy the rule instead of disabling it. If the rule is wrong for this codebase, change .oxlintrc.json in a guard-approved PR.");
scan(tests, SKIPPED_TEST, "make the test pass or delete it. A skipped golden proof is a hole in the lock.");

const scripts = JSON.parse(read("package.json")).scripts ?? {};
for (const [name, command] of Object.entries(scripts)) {
  if (BYPASS_FLAG.test(command)) problems.push(`package.json scripts.${name}: ${command}\n  Fix: remove the bypass flag; a failing step must fail.`);
}
if (scripts.lint !== "oxlint") problems.push(`package.json scripts.lint is "${scripts.lint}".\n  Fix: set it to exactly "oxlint"; rules and options live in .oxlintrc.json.`);
scan(tracked.filter((file) => file.startsWith(".github/workflows/")), BYPASS_FLAG, "remove the bypass; a failing step must fail the job.");

// Rule 5. GitHub only enforces the owner's review when the branch ruleset
// requires code-owner approval; this check makes the change visible either way.
const baseIndex = process.argv.indexOf("--base");
const base = baseIndex > 0 ? process.argv[baseIndex + 1] : process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null;
if (base) {
  const changed = [...new Set([...git("diff", "--no-renames", "--name-only", `${base}...HEAD`), ...git("diff", "--no-renames", "--name-only", "HEAD")])];
  changed.push(...git("ls-files", "--others", "--exclude-standard"));
  const guardChanges = [...new Set(changed)].filter((file) => GUARD_FILES.some((pattern) => pattern.test(file)));
  if (guardChanges.length && process.env.GUARD_APPROVED !== "true") {
    problems.push(`Guard files changed: ${guardChanges.join(", ")}\n  Fix: the repository owner reviews the change and adds the \`guard-approved\` label to the pull request. Agents never add it.`);
  }
}

if (problems.length) {
  console.error(`Guard failed (${problems.length}):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Guard passed: ${code.length} code files, ${tests.length} test files, ${Object.keys(scripts).length} scripts${base ? `, guard files unchanged or approved since ${base}` : ""}.`);
