import assert from "node:assert/strict";
import test from "node:test";
import { createFramePlayer } from "../src/weather/frames.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A renderer whose loads finish only when the test says so. */
function harness({ missing = new Set() } = {}) {
  const pending = new Map();
  const loads = [];
  const aborted = [];
  const displayed = [];
  const pruned = [];
  const timers = [];
  const player = createFramePlayer({
    load(time, signal) {
      loads.push(time);
      signal.addEventListener("abort", () => aborted.push(time));
      return new Promise((resolve) => pending.set(time, resolve));
    },
    display: (time) => displayed.push(time),
    prune: (keep) => pruned.push([...keep]),
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
  });
  async function finish(time) {
    const resolve = pending.get(time);
    assert.ok(resolve, `no pending load for ${time}`);
    pending.delete(time);
    resolve(missing.has(time) ? "missing" : "ready");
    await flush();
    await flush();
  }
  async function tick() {
    const fn = timers.shift();
    assert.ok(fn, "no timer queued");
    fn();
    await flush();
  }
  return { player, loads, aborted, displayed, pruned, pending, finish, tick, timers };
}

test("the label never runs ahead of the frame on screen", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300]);
  await flush();
  let s = h.player.state();
  assert.equal(s.requested, 300, "opens on the latest frame");
  assert.equal(s.shown, null, "nothing shown until the frame has loaded");
  assert.equal(s.loading, true);
  await h.finish(300);
  s = h.player.state();
  assert.equal(s.shown, 300);
  assert.deepEqual(h.displayed, [300]);
  h.player.step(-1);
  await flush();
  s = h.player.state();
  assert.equal(s.requested, 200);
  assert.equal(s.shown, 300, "still showing 300 while 200 loads");
});

test("neighbours preload and frames that leave the window are aborted", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300, 400, 500, 600]);
  await flush();
  assert.deepEqual(new Set(h.loads), new Set([600, 500]), "latest plus its previous neighbour");
  h.player.goTo(1);
  await flush();
  assert.ok(h.loads.includes(100) && h.loads.includes(200) && h.loads.includes(300));
  assert.ok(h.aborted.includes(600) && h.aborted.includes(500), "stale requests are cancelled");
  const lastPrune = h.pruned.at(-1);
  assert.deepEqual(new Set(lastPrune), new Set([100, 200, 300]));
  assert.ok(!h.player.state().inflight.includes(600));
});

test("an aborted load that settles late does not change the screen", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300, 400]);
  await flush();
  h.player.goTo(0);
  await flush();
  await h.finish(400); // arrives after it was cancelled
  assert.equal(h.player.state().shown, null);
  assert.ok(!h.displayed.includes(400));
});

test("missing frames are reported and skipped during playback", async () => {
  const h = harness({ missing: new Set([200]) });
  h.player.setFrames([100, 200, 300]);
  await flush();
  h.player.goTo(0);
  await flush();
  await h.finish(100);
  await h.finish(200);
  assert.deepEqual(h.player.state().missing, [200]);
  h.player.play();
  await flush();
  await h.tick();
  const s = h.player.state();
  assert.equal(s.requested, 300, "200 is skipped");
  assert.equal(s.shown, 100, "the screen keeps 100 until 300 arrives");
  await h.finish(300);
  assert.equal(h.player.state().shown, 300);
});

test("playback waits for a slow frame instead of skipping its label", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300]);
  await flush();
  h.player.goTo(0);
  await flush();
  await h.finish(100);
  h.player.play();
  await h.tick(); // -> 200 requested, still loading
  assert.equal(h.player.state().requested, 200);
  await h.tick(); // 200 still loading: hold
  assert.equal(h.player.state().requested, 200);
  assert.equal(h.player.state().shown, 100);
});

test("a refreshed list keeps the user's frame, and an empty list clears the screen", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300]);
  await flush();
  h.player.goTo(1);
  await flush();
  h.player.setFrames([200, 300, 400]);
  await flush();
  assert.equal(h.player.state().requested, 200);
  h.player.setFrames([300, 400, 500], { keepTime: false });
  await flush();
  assert.equal(h.player.state().requested, 500);
  h.player.setFrames([]);
  assert.equal(h.player.state().shown, null);
  assert.equal(h.displayed.at(-1), null);
});

test("destroy aborts every request and hides the layer", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300]);
  await flush();
  h.player.destroy();
  assert.ok(h.aborted.includes(300) && h.aborted.includes(200));
  assert.equal(h.displayed.at(-1), null);
  assert.deepEqual(h.pruned.at(-1), []);
});

test("the previously shown frame is released once the new one is on screen", async () => {
  const h = harness();
  h.player.setFrames([100, 200, 300, 400, 500, 600]);
  await flush();
  await h.finish(600);
  h.player.goTo(1);
  await flush();
  assert.ok(h.pruned.at(-1).includes(600), "600 is kept while 200 loads");
  await h.finish(200);
  assert.ok(!h.pruned.at(-1).includes(600), "600 is dropped once 200 is shown");
  assert.equal(h.player.state().shown, 200);
});

test('playback loads the configured number of frames ahead, and pausing drops them', () => {
  const asked = [];
  const player = createFramePlayer({ load: (time, signal) => { asked.push([time, signal]); return new Promise(() => {}); }, display() {}, playAhead: 4, setTimer: () => 1, clearTimer() {} });
  player.setFrames([1, 2, 3, 4, 5, 6, 7, 8]);
  player.play();
  assert.deepEqual(player.state().inflight.toSorted(), [1, 2, 3, 4, 5]);
  player.pause();
  assert.deepEqual(player.state().inflight.toSorted(), [1, 2]);
  player.destroy();
});
