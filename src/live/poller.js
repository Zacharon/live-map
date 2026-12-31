// A polite poller. It runs `run` now, then waits `intervalMs` after each run finishes, so a slow source
// is never hit twice at once. It runs only while isActive() is true (desk open, page visible), and stop()
// clears the timer and aborts the run in flight.
export function createPoller({ run, intervalMs = 120000, isActive = () => true, timers = globalThis, doc = globalThis.document } = {}) {
  let timer = null;
  let controller = null;
  let running = false;
  let started = false;

  const clear = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };

  function schedule() {
    clear();
    if (!started) return;
    timer = timers.setTimeout(tick, intervalMs);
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
    } catch { /* the run keeps its own error state */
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
  };
}
