import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createReporter, runSyntaxChecks } from "../scripts/lib/live-map-checks.mjs";

test("The validator checks every file and names each one that does not parse", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "live-map-syntax-"));
  try {
    await mkdir(path.join(root, "vendor"));
    for (let i = 0; i < 12; i++) await writeFile(path.join(root, `good-${i}.mjs`), `export const n = ${i};\n`);
    const clean = createReporter();
    await runSyntaxChecks(root, clean);
    assert.equal(clean.failed.length, 0);

    await writeFile(path.join(root, "bad-one.mjs"), "export const = 1;\n");
    await writeFile(path.join(root, "vendor", "bad-two.js"), "function (\n");
    const broken = createReporter();
    await runSyntaxChecks(root, broken);
    assert.equal(broken.failed.length, 1);
    assert.match(broken.failed[0].detail, /bad-one\.mjs/);
    assert.match(broken.failed[0].detail, /bad-two\.js/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
