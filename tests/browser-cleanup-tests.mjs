import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { removeOldProfiles, removeProfile } from "./golden/lib/browser.mjs";

const failsWith = (code) => async () => { throw Object.assign(new Error(code), { code }); };

test("a browser profile that Windows still holds does not fail the run", async () => {
  for (const code of ["EPERM", "EBUSY", "ENOTEMPTY"]) await removeProfile("held", failsWith(code));
});

test("any other clean-up error still fails the run", async () => {
  for (const code of ["EIO", "ENOSPC", "EACCES", undefined]) await assert.rejects(removeProfile("broken", failsWith(code)));
});

test("a folder that a running program holds is left, and goes once the program ends", async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "live-map-cleanup-"));
  writeFileSync(path.join(folder, "Preferences"), "{}");
  const holder = spawn(process.execPath, ["-e", "process.stdout.write('up'); setInterval(() => {}, 1000)"], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
  const ended = new Promise((resolve) => holder.once("exit", resolve));
  try {
    await new Promise((resolve, reject) => { holder.stdout.once("data", resolve); holder.once("error", reject); });
    // Only Windows refuses. The control shows that this folder is really held there.
    if (process.platform === "win32") await assert.rejects(rm(folder, { recursive: true, force: true }));
    await removeProfile(folder);
  } finally {
    holder.kill();
    await ended;
  }
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  assert.equal(existsSync(folder), false);
});

test("a new run deletes only old browser profiles", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "live-map-cleanup-"));
  const now = Date.now();
  const make = (name, ageMinutes) => {
    const folder = path.join(root, name);
    mkdirSync(folder);
    writeFileSync(path.join(folder, "Preferences"), "{}");
    const at = new Date(now - ageMinutes * 60_000);
    utimesSync(folder, at, at);
    return folder;
  };
  try {
    const old = make("live-map-golden-old", 61);
    const inUse = make("live-map-golden-in-use", 59);
    const other = make("someone-elses-folder", 600);
    await removeOldProfiles(root, now);
    assert.deepEqual([old, inUse, other].map((folder) => existsSync(folder)), [false, true, true]);

    const many = Array.from({ length: 12 }, (_, index) => make(`live-map-golden-many-${index}`, 90));
    const left = () => many.filter((folder) => existsSync(folder)).length;
    await removeOldProfiles(root, now);
    assert.equal(left(), 7, "five per start");
    await removeOldProfiles(root, now);
    await removeOldProfiles(root, now);
    assert.equal(left(), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
