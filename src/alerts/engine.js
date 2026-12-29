// Evaluates rules against the reports already loaded in the page. No requests.
//
// A rule is "primed" the first time it sees the loaded reports: every report present then is marked
// seen and none alerts. After that a report can alert when it was not seen before, or when it was seen as
// less serious than the rule asks for and has risen to that since. A rule that
// cannot be evaluated yet (waiting for the device location, or its geofence is gone) is left
// unprimed, so reports present when it becomes ready do not alert either. A rule that is off,
// or paused forgets what it saw, so it primes again when it resumes: nothing that arrived meanwhile
// is announced as new. A snoozed rule keeps looking without alerting, so what arrives during the
// snooze is seen, and what arrives after it alerts.
import { placeWatchEventKey } from './place-watch.js';
import { SEVERITY_RANK, alertForMatch, eventTime, isRuleActive, matchEvent, ruleNeeds } from './rules.js';

const SEEN_LIMIT = 3000;
// A report dated older than this is not news when it first appears, for example after a wider time window.
export const MAX_ALERT_AGE_MS = 48 * 3600000;

export function createEngine() {
  const seenByRule = new Map();

  function check(rules, events, context = {}, { now = Date.now(), paused = false } = {}) {
    const list = Array.isArray(events) ? events : [];
    const found = [];
    const live = new Set();
    for (const rule of rules) {
      const snoozed = rule.enabled && rule.snoozedUntil > now;
      if (paused || (!snoozed && !isRuleActive(rule, now))) { seenByRule.delete(rule.id); continue; }
      live.add(rule.id);
      if (ruleNeeds(rule, context)) { seenByRule.delete(rule.id); continue; }
      const primed = seenByRule.has(rule.id);
      // An empty load is not a baseline: wait for real reports before priming.
      if (!primed && !list.length) continue;
      const seen = primed ? seenByRule.get(rule.id) : new Map(); // report -> the most serious it was seen as
      const asked = SEVERITY_RANK[rule.minSeverity] ?? 0;
      for (const event of list) {
        const key = placeWatchEventKey(event);
        const rank = SEVERITY_RANK[event.severity] ?? 0;
        const before = seen.get(key);
        if (before === undefined || rank > before) seen.set(key, rank);
        if (before !== undefined && !(before < asked && rank >= asked)) continue;
        const when = eventTime(event);
        if (primed && !snoozed && !(when !== null && now - when > MAX_ALERT_AGE_MS) && matchEvent(rule, event, context)) found.push({ rule, event, alert: alertForMatch(rule, event, key, now) });
      }
      if (seen.size > SEEN_LIMIT) {
        const keep = [...seen].slice(-SEEN_LIMIT);
        seen.clear();
        for (const [key, rank] of keep) seen.set(key, rank);
      }
      seenByRule.set(rule.id, seen);
    }
    for (const id of seenByRule.keys()) if (!live.has(id)) seenByRule.delete(id);
    return found;
  }

  return {
    check,
    isPrimed: (id) => seenByRule.has(id),
    forget: (id) => { seenByRule.delete(id); },
    reset: () => seenByRule.clear(),
  };
}
