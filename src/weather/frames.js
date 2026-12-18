// Frame player for timed imagery. No DOM: the renderer is injected, so tests drive it directly.
// Rules: the label is always the time of the frame on screen, never of one still loading;
// neighbours preload; requests for frames that leave the window are aborted; missing frames are skipped.

export const SPEEDS = Object.freeze({ "0.5x": 1000, "1x": 500, "2x": 250 });
const HOLD_LAST_TICKS = 3;

/**
 * @param {object} options
 * @param {(time:number, signal:AbortSignal) => Promise<'ready'|'partial'|'missing'>} options.load
 * @param {(time:number|null) => void} options.display   show this frame (null hides all)
 * @param {(keep:Set<number>) => void} [options.prune]   drop renderer state for other frames
 * @param {(state:object) => void} [options.onChange]
 */
export function createFramePlayer({ load, display, prune = () => {}, onChange = () => {}, setTimer = globalThis.setTimeout.bind(globalThis), clearTimer = globalThis.clearTimeout.bind(globalThis), preload = 1, playAhead = preload + 1 }) {
  let frames = [];
  let target = -1; // index the user asked for
  let shown = null; // time actually on screen
  let playing = false;
  let speed = "1x";
  let timer = null;
  let holdTicks = 0;
  let destroyed = false;
  const status = new Map(); // time -> 'loading' | 'ready' | 'partial' | 'missing'
  const inflight = new Map(); // time -> AbortController

  function snapshot() {
    return {
      frames: frames.slice(),
      index: target,
      requested: target >= 0 ? frames[target] : null,
      shown,
      shownStatus: shown == null ? null : status.get(shown) || null,
      loading: target >= 0 && status.get(frames[target]) === "loading",
      requestedStatus: target >= 0 ? status.get(frames[target]) || null : null,
      playing,
      speed,
      missing: frames.filter((t) => status.get(t) === "missing"),
      inflight: [...inflight.keys()],
    };
  }

  function emit() {
    if (!destroyed) onChange(snapshot());
  }

  function windowTimes() {
    const keep = new Set();
    if (target < 0) return keep;
    const ahead = playing ? playAhead : preload;
    for (let k = -preload; k <= ahead; k += 1) {
      const i = target + k;
      if (i >= 0 && i < frames.length) keep.add(frames[i]);
    }
    if (shown != null) keep.add(shown);
    return keep;
  }

  function cancelOutside(keep) {
    for (const [time, controller] of inflight) {
      if (keep.has(time)) continue;
      controller.abort();
      inflight.delete(time);
      if (status.get(time) === "loading") status.delete(time);
    }
    for (const time of status.keys()) if (!keep.has(time) && status.get(time) !== "missing") status.delete(time);
    prune(keep);
  }

  function request(time) {
    if (status.has(time) && status.get(time) !== "loading") return;
    if (inflight.has(time)) return;
    const controller = new AbortController();
    inflight.set(time, controller);
    status.set(time, "loading");
    Promise.resolve()
      .then(() => load(time, controller.signal))
      .then((result) => (result === "ready" || result === "partial" ? result : "missing"), () => "missing")
      .then((result) => {
        if (controller.signal.aborted || destroyed) return;
        inflight.delete(time);
        status.set(time, result);
        if (time === frames[target] && result !== "missing") {
          show(time);
          // The frame shown before is no longer needed once this one is up.
          cancelOutside(windowTimes());
        }
        emit();
      });
  }

  function show(time) {
    shown = time;
    display(time);
  }

  function goTo(index) {
    if (!frames.length) return;
    target = Math.max(0, Math.min(frames.length - 1, index));
    const keep = windowTimes();
    cancelOutside(keep);
    // The requested frame first, then its neighbours.
    request(frames[target]);
    for (const time of keep) request(time);
    const st = status.get(frames[target]);
    if (st === "ready" || st === "partial") show(frames[target]);
    emit();
  }

  function nextPlayable(from) {
    for (let k = 1; k <= frames.length; k += 1) {
      const i = (from + k) % frames.length;
      if (status.get(frames[i]) !== "missing") return i;
    }
    return -1;
  }

  function tick() {
    timer = null;
    if (!playing || destroyed) return;
    const current = status.get(frames[target]);
    if (current === "loading") {
      // Wait for the frame rather than skip ahead with a wrong label.
      timer = setTimer(tick, SPEEDS[speed]);
      return;
    }
    if (target === frames.length - 1 && holdTicks < HOLD_LAST_TICKS) {
      holdTicks += 1;
      timer = setTimer(tick, SPEEDS[speed]);
      return;
    }
    holdTicks = 0;
    const next = nextPlayable(target);
    if (next >= 0) goTo(next);
    timer = setTimer(tick, SPEEDS[speed]);
  }

  return {
    setFrames(times, { keepTime = true, startAt = null } = {}) {
      const previous = target >= 0 ? frames[target] : null;
      frames = [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b);
      for (const time of status.keys()) if (!frames.includes(time)) status.delete(time);
      if (!frames.length) {
        target = -1;
        cancelOutside(new Set());
        shown = null;
        display(null);
        emit();
        return;
      }
      const keepIndex = keepTime && previous != null ? frames.indexOf(previous) : -1;
      // startAt: a time to open on (the latest frame at or before it), so a forecast can open at "now".
      let startIndex = frames.length - 1;
      if (startAt != null) {
        const at = frames.findLastIndex((t) => t <= startAt);
        startIndex = at >= 0 ? at : 0;
      }
      goTo(keepIndex >= 0 && !playing ? keepIndex : startIndex);
    },
    goTo,
    step(delta) {
      if (playing) this.pause();
      goTo(target + delta);
    },
    latest() {
      goTo(frames.length - 1);
    },
    play() {
      if (!frames.length || playing) return;
      playing = true;
      holdTicks = 0;
      if (target === frames.length - 1) goTo(0);
      else goTo(target);
      timer = setTimer(tick, SPEEDS[speed]);
      emit();
    },
    pause() {
      playing = false;
      if (timer != null) clearTimer(timer);
      timer = null;
      goTo(target);
    },
    toggle() {
      if (playing) this.pause();
      else this.play();
    },
    setSpeed(value) {
      if (SPEEDS[value]) speed = value;
      emit();
    },
    state: snapshot,
    destroy() {
      destroyed = true;
      playing = false;
      if (timer != null) clearTimer(timer);
      for (const controller of inflight.values()) controller.abort();
      inflight.clear();
      status.clear();
      prune(new Set());
      display(null);
    },
  };
}
