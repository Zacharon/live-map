// Every test file must be run by something. A file that nothing runs looks like proof and proves nothing.
// Runs: the patterns and files in package.json, the workflows and golden/paths.json. Helpers count when a
// test, script or helper names their exact path in quotes, as an import does. Not seen: a file that runs but
// holds no test, a job that never starts, or two helpers that only import each other.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const NOT_RUN = {
  "tests/reference-terminal-browser.mjs": "a long walk through the whole page, run by hand",
};

/**
 * @param {string[]} files test files @param {string} runners text that names what runs
 * @param {Map<string, string>} sources text of the files that may import one, by path
 */
function neverRun(files, runners, sources) {
  const patterns = [...runners.matchAll(/tests\/[\w./*-]+\.(?:mjs|cjs|js)/g)].map(([pattern]) => pattern);
  const matches = (file) => patterns.some((pattern) => new RegExp(`^${pattern.replaceAll(".", "\\.").replaceAll("*", "[^/]*")}$`).test(file));
  // A quoted path is read from the file's own folder, as an import is, and from the root, as a command is.
  const named = new Set([...sources].filter(([from]) => !(from in NOT_RUN)).flatMap(([from, text]) =>
    [...text.matchAll(/["'`]([\w./-]+\.(?:mjs|cjs|js))["'`]/g)].flatMap(([, name]) => [path.posix.join(path.posix.dirname(from), name), path.posix.normalize(name)]).filter((file) => file !== from)));
  const imported = (file) => named.has(file);
  return files.filter((file) => !matches(file) && !imported(file));
}

const slashes = (name) => name.replaceAll("\\", "/");
const list = (folder) => readdirSync(path.join(ROOT, folder), { recursive: true, encoding: "utf8" }).filter((name) => /\.(?:mjs|cjs|js)$/.test(name)).map((name) => `${folder}/${slashes(name)}`);
const read = (file) => readFileSync(path.join(ROOT, file), "utf8");

test("every test file is run by a command, a workflow or a golden path", () => {
  const files = list("tests");
  assert.ok(files.length > 100, `only ${files.length} test files found`);
  const workflows = readdirSync(path.join(ROOT, ".github/workflows")).map((name) => read(`.github/workflows/${name}`));
  const runners = [read("package.json"), read("golden/paths.json"), ...workflows].join("\n");
  // This file names the exceptions, which is not a use of them.
  const users = [...files, ...list("scripts")].filter((file) => file !== "tests/tests-are-run-tests.mjs");
  const sources = new Map(users.map((file) => [file, read(file)]));
  assert.deepEqual(neverRun(files, runners, sources).sort(), Object.keys(NOT_RUN).sort(), "name the file *-tests.mjs, or give a reason in NOT_RUN");
});

test("the check sees a file that nothing runs", () => {
  const runners = 'node --test "tests/*-tests.mjs" tests/run-tests.mjs';
  const sources = new Map([["tests/map-tests.mjs", 'import "./helpers/shared.mjs"; // once in tests/old/forgotten.mjs'], ["tests/lonely.mjs", 'import "./lonely.mjs";']]);
  const run = ["tests/map-tests.mjs", "tests/run-tests.mjs", "tests/helpers/shared.mjs"];
  // One letter short, one folder too deep, another ending, a file that only names itself, one with the same
  // name as a file that is used, and one that only a comment mentions.
  const missed = ["tests/map-test.mjs", "tests/deep/map-tests.mjs", "tests/map-tests.js", "tests/lonely.mjs", "tests/other/shared.mjs", "tests/old/forgotten.mjs"];
  assert.deepEqual(neverRun([...run, ...missed], runners, sources), missed);
});
