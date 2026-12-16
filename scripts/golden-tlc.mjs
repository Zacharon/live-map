#!/usr/bin/env node
// Model-checks golden/specs/*.tla with TLC.
// <Spec>.cfg must pass. Every <Spec>_Broken*.cfg must FAIL with a property
// violation, which proves the check can catch the bug it describes.
// Needs Java 17+. Verifies a locally supplied tla2tools.jar against the pinned SHA-256.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Pinned to the stable 1.7.4 release: the v1.8.0 asset is a rolling development
// build that upstream replaces in place, which breaks a pinned checksum.
const TLA_VERSION = "1.7.4";
const TLA_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const TLA_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`;

const root = path.resolve(import.meta.dirname, "..");
const specsDir = path.join(root, "golden", "specs");
const jar = process.env.TLA_TOOLS_JAR || path.join(root, ".cache", `tla2tools-${TLA_VERSION}.jar`);

const sha256 = (/** @type {Buffer} */ bytes) => createHash("sha256").update(bytes).digest("hex");

function verifyJar() {
  let contents;
  try {
    contents = readFileSync(jar);
  } catch (error) {
    throw Error(`Cannot read TLC at ${jar}. Download ${TLA_URL} and set TLA_TOOLS_JAR to that file.`, { cause: error });
  }
  if (sha256(contents) !== TLA_SHA256) throw Error(`TLC checksum mismatch. Replace ${jar} with the pinned ${TLA_VERSION} release.`);
}

/** @param {string} spec @param {string} cfg */
function runTlc(spec, cfg) {
  const metadir = mkdtempSync(path.join(os.tmpdir(), "live-map-tlc-"));
  const result = spawnSync("java", [
    "-XX:+UseParallelGC", "-cp", jar, "tlc2.TLC",
    "-workers", "auto", "-cleanup", "-metadir", metadir, "-config", cfg, spec,
  ], { cwd: specsDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  rmSync(metadir, { recursive: true, force: true });
  const output = `${result.stdout}${result.stderr}`;
  const violated = /(Invariant|Action property|Temporal properties|property) .*(is )?violated/i.test(output);
  const passed = result.status === 0 && /Model checking completed\. No error has been found\./.test(output);
  // The last count is the final total; earlier ones are progress reports.
  const states = [...output.matchAll(/(\d[\d,]*) distinct states found/g)].at(-1)?.[1] ?? "?";
  return { passed, violated, states, output, status: result.status };
}

/** @param {string[]} [only] spec module names to check; all when empty */
export function checkSpecs(only = []) {
  const specs = readdirSync(specsDir).filter((file) => file.endsWith(".tla"))
    .map((file) => file.slice(0, -4)).filter((name) => !name.includes("_TTrace_") && (!only.length || only.includes(name)));
  const unknown = only.filter((name) => !specs.includes(name));
  if (unknown.length || !specs.length) throw Error(`No TLC spec found for ${unknown.join(", ") || "the configured directory"}.`);
  verifyJar();
  let failures = 0;
  for (const name of specs) {
    const configs = readdirSync(specsDir).filter((file) => file === `${name}.cfg` || (file.startsWith(`${name}_Broken`) && file.endsWith(".cfg")));
    if (!configs.includes(`${name}.cfg`)) { console.error(`FAIL ${name}: missing ${name}.cfg`); failures++; continue; }
    if (configs.length < 2) { console.error(`FAIL ${name}: add at least one ${name}_Broken*.cfg that must fail`); failures++; }
    for (const cfg of configs) {
      const mustFail = cfg !== `${name}.cfg`;
      const result = runTlc(`${name}.tla`, cfg);
      const ok = mustFail ? result.violated : result.passed;
      console.log(`${ok ? "PASS" : "FAIL"} ${cfg}: ${mustFail ? (result.violated ? "violation found as required" : "expected a violation, none found") : (result.passed ? "no error" : "error found")} (${result.states} distinct states)`);
      if (!ok) {
        failures++;
        console.error(result.output.split("\n").slice(-60).join("\n"));
        if (mustFail) console.error(`Fix: the model no longer catches the bug described at the top of ${cfg}. Strengthen the invariants in ${name}.tla.`);
        else console.error(`Fix: the code (or the model) breaks a ${name} safety property. Read the trace above, fix the code, or update ${name}.tla if the design changed on purpose.`);
      }
    }
  }
  return failures === 0;
}

if (process.argv[1] === import.meta.filename) {
  const ok = checkSpecs(process.argv.slice(2));
  process.exit(ok ? 0 : 1);
}
