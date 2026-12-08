#!/usr/bin/env node
// Model-checks golden/specs/*.tla with TLC.
// <Spec>.cfg must pass. Every <Spec>_Broken*.cfg must FAIL with a property
// violation, which proves the check can catch the bug it describes.
// Needs Java 17+. Downloads the pinned tla2tools.jar once and verifies its SHA-256.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const TLA_VERSION = "1.8.0";
const TLA_SHA256 = "28db9aefb82351b746c3d87cfab58a9c82ae704ebcc9ee7544b79e68462d6f1b";
const TLA_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`;

const root = path.resolve(import.meta.dirname, "..");
const specsDir = path.join(root, "golden", "specs");
const jar = path.join(root, ".cache", `tla2tools-${TLA_VERSION}.jar`);

const sha256 = (/** @type {Buffer} */ bytes) => createHash("sha256").update(bytes).digest("hex");

async function ensureJar() {
  if (existsSync(jar) && sha256(readFileSync(jar)) === TLA_SHA256) return;
  mkdirSync(path.dirname(jar), { recursive: true });
  const response = await fetch(TLA_URL);
  if (!response.ok) throw Error(`Download failed: ${response.status} ${TLA_URL}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== TLA_SHA256) throw Error(`tla2tools.jar checksum mismatch: got ${actual}, expected ${TLA_SHA256}`);
  writeFileSync(jar, bytes);
}

/** @param {string} spec @param {string} cfg */
function runTlc(spec, cfg) {
  const metadir = mkdtempSync(path.join(os.tmpdir(), "live-map-tlc-"));
  const result = spawnSync("java", [
    "-XX:+UseParallelGC", "-cp", jar, "tlc2.TLC",
    "-workers", "auto", "-cleanup", "-noGenerateSpecTE", "-metadir", metadir, "-config", cfg, spec,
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
export async function checkSpecs(only = []) {
  const specs = readdirSync(specsDir).filter((file) => file.endsWith(".tla"))
    .map((file) => file.slice(0, -4)).filter((name) => !name.includes("_TTrace_") && (!only.length || only.includes(name)));
  const unknown = only.filter((name) => !specs.includes(name));
  if (unknown.length || !specs.length) throw Error(`No TLC spec found for ${unknown.join(", ") || "the configured directory"}.`);
  await ensureJar();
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
  const ok = await checkSpecs(process.argv.slice(2));
  process.exit(ok ? 0 : 1);
}
