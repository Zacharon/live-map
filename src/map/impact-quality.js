// Observe display callbacks during active rendering, including ticks skipped by
// the frame limiter. One slow refresh or returning from a hidden tab never changes tier.
export function adaptiveQuality() {
  let tier = 0,
    last = null,
    samples = [],
    slow = 0,
    fast = 0,
    hold = 0;
  return {
    get tier() {
      return tier;
    },
    reset() {
      tier = 0;
      last = null;
      samples = [];
      slow = fast = hold = 0;
    },
    sample(now, active) {
      const elapsed = last == null ? 0 : now - last;
      last = active ? now : null;
      if (!active || elapsed > 200 || elapsed < 0) {
        samples = [];
        slow = fast = 0;
        return false;
      }
      if (!elapsed || now < hold) return false;
      samples.push(elapsed);
      if (samples.length < 36) return false;
      samples.sort((a, b) => a - b);
      const p75 = samples[26];
      samples = [];
      slow = p75 > 26 ? slow + 1 : 0;
      fast = p75 < 19 ? fast + 1 : 0;
      if ((tier < 2 && slow >= 2) || (tier > 0 && fast >= 4)) {
        tier += slow >= 2 ? 1 : -1;
        slow = fast = 0;
        hold = now + 5000;
        return true;
      }
      return false;
    },
  };
}
