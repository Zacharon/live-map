// Cockpit camera: rides with a selected aircraft, vessel or satellite.
// Contacts replay their observed reports a little behind real time, so the
// camera moves only between two real reports (great-circle interpolation,
// labelled). Past the last report it holds and says so. Across a reporting
// gap it jumps rather than drawing a path nobody reported. Satellites are SGP4
// estimates from dated elements and are labelled as such. Exit restores the
// view that was there before entry.

import {positionAt, positionLabel, cleanSamples, bearingDeg, GAP_MS} from './track-math.js';
import {samplesOf} from './track-store.js';
import {geodeticEstimate, buildSatrecs} from './catalog.js';
import {elementAge} from '../map/orbit-catalog.js';

const READOUT_MS = 250;
const POLL_MS = 1000;

const VIEW = {aircraft: {range: 1800, pitch: -18}, vessel: {range: 900, pitch: -28}, satellite: {range: 90000, pitch: -35}};

export function createCockpit({camera, getState, onReadout = () => {}, onExit = () => {}}) {
  let session = null;

  function findObject(id) {
    return (getState?.()?.movingObjects || []).find((o) => o.id === id) || null;
  }

  function pollContact() {
    const object = findObject(session.id);
    if (object) {
      session.object = object;
      session.samples = cleanSamples([...session.samples, ...samplesOf(object)]).slice(-600);
    }
  }

  function contactFix(now, dt) {
    const list = session.samples;
    if (!list.length) return {state: 'none'};
    const last = list.at(-1).observedAt;
    // Never run past the newest report: hold there until another arrives.
    session.displayAt = Math.min(last, session.displayAt + dt);
    let fix = positionAt(list, session.displayAt);
    if (session.displayAt >= last) return {...fix, state: 'hold', sinceReportMs: Math.max(0, now - last)};
    if (fix.state === 'gap') {
      // Jump to the far side of a gap instead of crawling through it.
      session.notes.add(`Skipped a ${Math.round(fix.gapMs / 60000)} min reporting gap`);
      session.displayAt = fix.to.observedAt;
      fix = positionAt(list, session.displayAt);
    }
    return fix;
  }

  function frame(time) {
    if (!session) return;
    const dt = session.lastFrame == null ? 0 : time - session.lastFrame;
    session.lastFrame = time;
    const now = Date.now();
    let fix;
    if (session.kind === 'satellite') {
      const estimate = geodeticEstimate(session.satrec, now);
      const ahead = estimate && geodeticEstimate(session.satrec, now + 1000);
      fix = estimate ? {...estimate, state: 'estimate', heading: ahead ? bearingDeg(estimate, ahead) : null, speed: null} : {state: 'none'};
    } else {
      if (now - session.lastPoll > POLL_MS) {
        session.lastPoll = now;
        pollContact();
      }
      fix = contactFix(now, dt);
    }
    if (fix.latitude != null) camera.chase(fix, VIEW[session.kind] || VIEW.aircraft);
    if (now - session.lastReadout > READOUT_MS) {
      session.lastReadout = now;
      onReadout(readout(fix, now));
    }
    session.raf = requestAnimationFrame(frame);
  }

  function readout(fix, now) {
    // samplesOf() already converted reported speed to knots.
    const knots = session.kind === 'satellite' ? null : fix.speed ?? null;
    const lastReport = session.samples.at(-1)?.observedAt ?? null;
    return {
      kind: session.kind,
      id: session.id,
      name: session.name,
      state: fix.state,
      label: fix.state === 'estimate' ? `SGP4 estimate from elements, ${session.ageLabel}. Not an observation` : positionLabel(fix),
      latitude: fix.latitude ?? null,
      longitude: fix.longitude ?? null,
      altitudeM: fix.altitude ?? null,
      speedKnots: knots,
      heading: fix.heading ?? null,
      headingBasis: session.kind === 'satellite' ? 'computed from the estimate' : 'reported',
      behindLatestS: session.kind === 'satellite' || lastReport == null ? null : Math.max(0, Math.round((lastReport - (session.displayAt ?? lastReport)) / 1000)),
      latestReportAgeS: lastReport == null ? null : Math.max(0, Math.round((now - lastReport) / 1000)),
      notes: [...session.notes].slice(-3),
      view: camera.hasGlobe() ? 'globe' : 'map',
    };
  }

  function enter(target) {
    if (session) exit({restore: false});
    const saved = camera.saveView();
    if (target?.kind === 'satellite') {
      const object = target.object;
      const age = elementAge(String(object?.omm?.EPOCH), Date.now());
      if (age.state === 'refused') throw new Error('Elements for this satellite are too old to follow');
      const [satrec] = buildSatrecs([object.omm]);
      if (!satrec || !geodeticEstimate(satrec, Date.now())) throw new Error('No orbital solution for this satellite');
      session = {kind: 'satellite', id: object.id, name: object.name, satrec, ageLabel: age.label.split(' · ')[0].toLowerCase(), samples: [], notes: new Set()};
    } else {
      const object = findObject(target?.id);
      if (!object) throw new Error('That contact is not in the current view');
      const samples = cleanSamples([...(target.history || []), ...samplesOf(object)]);
      if (!samples.length) throw new Error('That contact has no reported position');
      const last = samples.at(-1).observedAt;
      // Start one report behind the latest when that leg has no gap, so the
      // camera has two real reports to move between.
      const prev = samples.at(-2);
      const start = prev && last - prev.observedAt <= GAP_MS ? prev.observedAt : last;
      session = {kind: object.objectType, id: object.id, name: object.displayName, object, samples, displayAt: start, notes: new Set(), lastPoll: Date.now()};
    }
    Object.assign(session, {saved, lastFrame: null, lastReadout: 0});
    session.raf = requestAnimationFrame(frame);
    return {id: session.id, kind: session.kind, name: session.name};
  }

  function exit({restore = true} = {}) {
    if (!session) return false;
    cancelAnimationFrame(session.raf);
    const {saved} = session;
    session = null;
    camera.release();
    if (restore) camera.restoreView(saved);
    onExit();
    return true;
  }

  return {enter, exit, active: () => (session ? {id: session.id, kind: session.kind, name: session.name} : null)};
}
