import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fetchWithTimeout } from "../scripts/lib/live-map-checks.mjs";

test("the deadline remains active while reading text after headers", async t => {
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => ({
    async text() {
      await wait(50);
      signal.throwIfAborted();
      return "late body";
    },
  }));
  const response = await fetchWithTimeout("https://example.invalid/", {}, 10);
  await assert.rejects(response.text(), error => ["AbortError", "TimeoutError"].includes(error.name));
});
