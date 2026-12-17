// A polite poller. It runs `run` now, then waits `intervalMs` after each run finishes, so a slow source
// is never hit twice at once. It runs only while isActive() is true (desk open, page visible), doubles its
// wait after a failure up to maxBackoffMs, and stop() clears the timer and aborts the run in flight.
export function createPoller({ run, intervalMs = 120000, maxBackoffMs = 600000, isActive = () => true, timers = globalThis, doc = globalThis.document } = {}) {
  let timer = null;
  let controller = null;
  let running = false;
  let started = false;
  let failures = 0;

  const clear = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };
  const wait = () => Math.min(maxBackoffMs, intervalMs * 2 ** Math.min(failures, 6));

  function schedule() {
    clear();
    if (!started) return;
    timer = timers.setTimeout(tick, wait());
  }

  async function tick() {
    timer = null;
    if (!started || running) return;
    if (!isActive()) { schedule(); return; }
    running = true;
    controller = new AbortController();
    const { signal } = controller;
    try {
      await run(signal);
      failures = 0;
    } catch {
      if (!signal.aborted) failures += 1;
    } finally {
      running = false;
      controller = null;
      schedule();
    }
  }

  const onVisibility = () => { if (started && doc && !doc.hidden && !running) { clear(); void tick(); } };

  return {
    start() {
      if (started) return;
      started = true;
      doc?.addEventListener?.('visibilitychange', onVisibility);
      void tick();
    },
    stop() {
      started = false;
      clear();
      controller?.abort();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    },
    // Run once now, for example after the map moved to a new city.
    refresh() { if (started && !running) { clear(); void tick(); } },
    get running() { return running; },
    get started() { return started; },
    get failures() { return failures; },
  };
}
