// Golden end-to-end test for the stored-USGS change feed.
//
// This is the bridge between golden/specs/ChangeFeed.tla and the real code:
// a seeded PRNG drives the TLA+ actions (Collect, Dispatch, Retention,
// Snapshot, Poll) against the real ingestion, outbox, retention and API
// modules on an in-process PGlite + PostGIS database, while a pure-JS
// reference model predicts every database write. After every step the test
// compares the live tables with the model and checks the TLA+ properties
// NoSilentMiss, IdsSane and HighMonotoneWithinEpoch against the live tables.
//
// Hermetic: no network, no real Postgres. The only schema deviation from the
// migrations is a fake database clock: lm_outbox.created_at and
// lm_change_log.committed_at default to golden_test_now() instead of now(), so
// retention ages rows on the test's clock (the recovery test does the same
// thing with direct UPDATEs).
//
// Two cases the TLA+ spec calls immaterial are asserted like any other: a
// correction whose previous revision retention redacted before dispatch, and a
// withdrawal of a record that is already absent (it writes no outbox row).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { commitUsgsFeed } from "../../src/ingestion/usgs-pipeline.js";
import { dispatchUsgsOutbox } from "../../src/ingestion/usgs-outbox.js";
import { cleanupUsgsRetention } from "../../src/ingestion/usgs-retention.js";
import { encodeUsgsCursor, parseUsgsCursor } from "../../src/ingestion/change-cursor.js";
import { createChangesResponse } from "../../src/api/changes-response.js";
import { createEventsResponse } from "../../src/api/events-response.js";
import { EVENT_PROVIDERS } from "../../src/data/providers/registry.js";

// "chaotic": partial feeds and a lagging dispatcher, so retention often
// expires pending work and rotates the epoch. "steady": every collection
// carries all records and dispatch keeps up, so retention mostly just trims
// the log (TrimLog without rotation), which is how a quiet follower reaches
// cursor-expired.
const PROFILES = {
  chaotic: { feedSizes: [0, 1, 1, 2, 2, 3], collect: 0.30, dispatch: 0.50, retention: 0.62, snapshot: 0.70, poll: 0.96,
    dispatchLimits: [1, 50], offline: 0.04 },
  steady: { feedSizes: [3], collect: 0.25, dispatch: 0.55, retention: 0.65, snapshot: 0.70, poll: 0.96,
    dispatchLimits: [50], offline: 0.06 },
};
const SEEDS = [[0x5eed01, "chaotic"], [0xc0ffee, "chaotic"], [20261207, "steady"]];
const STEPS = 150;
const RETENTION_DAYS = 1;
const DAY = 86400000;
const HOUR = 3600000;
const T0 = Date.parse("2026-03-01T00:00:00.000Z");
const MAX_SPAN = 25 * DAY; // stays inside the 720 h snapshot window
const RECS = ["golden-a", "golden-b", "golden-c"];
const BASES = { "golden-a": [10, 20], "golden-b": [60, -20], "golden-c": [-100, 40] };
const OFFSETS = [-0.5, -0.2, 0, 0.2, 0.5];
const MAGS = [2.5, 3.1, 4.2, 4.9, 5.6, 6.6, 7.4, 8.3];
const REASONS_409 = new Set(["cursor-version-changed", "cursor-epoch-changed", "cursor-expired", "cursor-ahead-of-database"]);
const REDACTED = { retentionStatus: "expired" };

const noNetwork = EVENT_PROVIDERS.filter((provider) => provider.id !== "usgs").map((provider) => ({
  providerId: provider.id, status: "unavailable", events: [], rejectedCount: 0,
  fetchedAt: new Date(T0).toISOString(), cached: false, stale: false,
}));

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round1 = (value) => Math.round(value * 10) / 10;
const sameValue = (a, b) => (a == null && b == null)
  || (a != null && b != null && a.mag === b.mag && a.lon === b.lon && a.lat === b.lat);
const show = (value) => value == null ? "absent" : `M${value.mag}@${value.lon},${value.lat}`;

// Built once (create + migrations take ~13 s); each seed runs on its own clone.
async function migratedTemplate() {
  const db = await PGlite.create({ extensions: { postgis } });
  for (const name of ["001_usgs_evidence.sql", "002_usgs_recovery.sql"]) {
    await db.exec(await readFile(new URL(`../../db/migrations/${name}`, import.meta.url), "utf8"));
  }
  await db.query("UPDATE lm_source_policies SET collection_enabled = true, normalized_retention_days = $1 WHERE source_id = 'usgs'",
    [RETENTION_DAYS]);
  await db.exec(`
    CREATE TABLE golden_test_clock (t timestamptz NOT NULL);
    INSERT INTO golden_test_clock VALUES ('${new Date(T0).toISOString()}');
    CREATE FUNCTION golden_test_now() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT t FROM golden_test_clock';
    ALTER TABLE lm_outbox ALTER COLUMN created_at SET DEFAULT golden_test_now();
    ALTER TABLE lm_change_log ALTER COLUMN committed_at SET DEFAULT golden_test_now();
  `);
  return db;
}

async function runSeed(template, seed, profile, profileName) {
  const rand = mulberry32(seed);
  const int = (n) => Math.floor(rand() * n);
  const pick = (items) => items[int(items.length)];
  const db = await template.clone();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM lm_observation_revisions")).rows[0].n, 0, "clone starts empty");
  const where = { seed, step: 0, action: "init" };
  const ctx = (message) => `seed=${seed} step=${where.step} action=${where.action}: ${message}`;

  // ---------------------------------------------------------------- model
  let clock = T0;
  let lastUpdated = T0;
  let titleSerial = 0;
  let nextRevisionId = 1;
  let nextOutboxId = 1;
  const records = Object.fromEntries(RECS.map((rec) => [rec, {
    currentRevisionId: null, currentUpdated: null, lastSeen: null, lastFeature: null, cur: null,
  }]));
  const revisions = new Map(); // revisionId -> { rec, retrievedAt, withdrawn, redacted }
  const hashes = new Set();
  const outbox = []; // { id, rec, revisionId, previousRevisionId, kind, createdAt, dispatchedAt, expired, prev, next, material }
  const log = []; // { id, outboxId, rec, committedAt }
  let high = 0;
  let floor = 0;
  let epoch = (await db.query("SELECT epoch FROM lm_change_feed_state WHERE source_id = 'usgs'")).rows[0].epoch;
  let observedHigh = 0;
  let observedFloor = 0;
  let observedEpoch = epoch;

  const stats = {
    actions: {}, status409: {}, rotations: 0, trims: 0, redactedCurrent: 0, redactedPrevious: 0,
    surfaced: 0, immaterialSuppressed: 0, silentChecks: 0, outOfOrder: 0, duplicates: 0,
  };
  const bump = (bag, key, by = 1) => { bag[key] = (bag[key] || 0) + by; };

  // ------------------------------------------------------------- database
  async function setClock(ms) {
    clock = ms;
    await db.query("UPDATE golden_test_clock SET t = $1", [new Date(ms).toISOString()]);
  }

  async function liveCurrent() {
    const rows = (await db.query(
      `SELECT source_record_id, revision_id::int AS revision_id,
              (event_json->'metadata'->>'magnitude')::float8 AS mag,
              (event_json->>'longitude')::float8 AS lon, (event_json->>'latitude')::float8 AS lat,
              ST_X(position::geometry) AS px, ST_Y(position::geometry) AS py, event_id
       FROM lm_events_current ORDER BY source_record_id`,
    )).rows;
    const map = new Map();
    for (const row of rows) {
      assert.equal(row.event_id, `usgs:${row.source_record_id}`, ctx("event_id"));
      assert.equal(row.px, row.lon, ctx("position longitude matches event_json"));
      assert.equal(row.py, row.lat, ctx("position latitude matches event_json"));
      map.set(row.source_record_id, { revisionId: row.revision_id, mag: row.mag, lon: row.lon, lat: row.lat });
    }
    return map;
  }

  async function feedState() {
    const row = (await db.query("SELECT epoch, floor_change_id::int AS floor, high_change_id::int AS high FROM lm_change_feed_state WHERE source_id = 'usgs'")).rows[0];
    return row;
  }

  // Compare every table the change feed owns with the reference model.
  async function checkDatabase() {
    const current = await liveCurrent();
    for (const rec of RECS) {
      const expected = records[rec].cur;
      const actual = current.get(rec) || null;
      assert.deepEqual(actual, expected ? { ...expected } : null, ctx(`lm_events_current for ${rec}`));
    }
    assert.equal(current.size, RECS.filter((rec) => records[rec].cur).length, ctx("lm_events_current row count"));

    const observations = (await db.query(
      "SELECT source_record_id, current_revision_id::int AS current, last_seen_at FROM lm_observations ORDER BY source_record_id",
    )).rows;
    for (const row of observations) {
      const model = records[row.source_record_id];
      assert.equal(row.current, model.currentRevisionId, ctx(`current_revision_id for ${row.source_record_id}`));
      assert.equal(new Date(row.last_seen_at).getTime(), model.lastSeen, ctx(`last_seen_at for ${row.source_record_id}`));
    }
    assert.equal(observations.length, RECS.filter((rec) => records[rec].lastSeen != null).length, ctx("observation count"));

    const revisionRows = (await db.query(
      "SELECT revision_id::int AS id, source_record_id, record_status, event_json, retrieved_at FROM lm_observation_revisions ORDER BY revision_id",
    )).rows;
    assert.deepEqual(revisionRows.map((row) => row.id), [...revisions.keys()], ctx("revision ids"));
    for (const row of revisionRows) {
      const model = revisions.get(row.id);
      assert.equal(row.source_record_id, model.rec, ctx(`revision ${row.id} record`));
      assert.equal(row.record_status, model.withdrawn ? "withdrawn" : "current", ctx(`revision ${row.id} status`));
      assert.equal(new Date(row.retrieved_at).getTime(), model.retrievedAt, ctx(`revision ${row.id} retrieved_at`));
      if (model.withdrawn) assert.equal(row.event_json, null, ctx(`revision ${row.id} withdrawn json`));
      else if (model.redacted) assert.deepEqual(row.event_json, REDACTED, ctx(`revision ${row.id} redacted`));
      else assert.equal(row.event_json?.metadata?.magnitude, model.value.mag, ctx(`revision ${row.id} retained json`));
    }

    const outboxRows = (await db.query(
      `SELECT outbox_id::int AS id, source_record_id, revision_id::int AS revision_id,
              previous_revision_id::int AS previous_revision_id, change_kind, created_at, dispatched_at, expiration_reason
       FROM lm_outbox ORDER BY outbox_id`,
    )).rows;
    assert.equal(outboxRows.length, outbox.length, ctx("outbox row count"));
    outboxRows.forEach((row, index) => {
      const model = outbox[index];
      assert.deepEqual(
        [row.id, row.source_record_id, row.revision_id, row.previous_revision_id, row.change_kind, new Date(row.created_at).getTime()],
        [model.id, model.rec, model.revisionId, model.previousRevisionId, model.kind, model.createdAt],
        ctx(`outbox row ${row.id}`),
      );
      if (model.dispatchedAt == null) assert.equal(row.dispatched_at, null, ctx(`outbox ${row.id} still pending`));
      else assert.equal(new Date(row.dispatched_at).getTime(), model.dispatchedAt, ctx(`outbox ${row.id} dispatched_at set`));
      assert.equal(row.expiration_reason, model.expired ? "retention-expired" : null, ctx(`outbox ${row.id} expiration_reason`));
    });

    const logRows = (await db.query(
      "SELECT change_id::int AS id, outbox_id::int AS outbox_id, source_record_id, committed_at FROM lm_change_log ORDER BY change_id",
    )).rows;
    assert.deepEqual(
      logRows.map((row) => [row.id, row.outbox_id, row.source_record_id, new Date(row.committed_at).getTime()]),
      log.map((row) => [row.id, row.outboxId, row.rec, row.committedAt]),
      ctx("lm_change_log rows"),
    );
    // Only material outbox rows reach the change log (spec Begin: id = 0 otherwise).
    for (const row of logRows) {
      const source = outbox.find((item) => item.id === row.outbox_id);
      assert.ok(source?.material, ctx(`change ${row.id} came from immaterial outbox ${row.outbox_id}`));
    }

    const state = await feedState();
    assert.equal(state.epoch, epoch, ctx("epoch"));
    assert.equal(state.high, high, ctx("high_change_id"));
    assert.equal(state.floor, floor, ctx("floor_change_id"));
    // HighMonotoneWithinEpoch (and the floor never moves back either).
    if (state.epoch === observedEpoch) {
      assert.ok(state.high >= observedHigh, ctx(`high decreased ${observedHigh} -> ${state.high} within one epoch`));
      assert.ok(state.floor >= observedFloor, ctx(`floor decreased ${observedFloor} -> ${state.floor} within one epoch`));
    }
    observedEpoch = state.epoch;
    observedHigh = state.high;
    observedFloor = state.floor;
    // IdsSane.
    assert.ok(state.floor <= state.high, ctx("floor <= high"));
    for (const row of logRows) {
      assert.ok(row.id > state.floor && row.id <= state.high, ctx(`change ${row.id} outside (${state.floor}, ${state.high}]`));
    }
  }

  // ------------------------------------------------------------- follower
  const follower = { view: new Map(), cursor: null, epoch: null, pos: null };

  async function fetchSnapshot() {
    const response = await createEventsResponse(new Request("https://local.test/api/events?hours=720"), {
      usgsDb: db, now: clock, providerResultsOverride: noNetwork,
    });
    assert.equal(response.status, 200, ctx("snapshot status"));
    const body = await response.json();
    const events = new Map();
    for (const event of body.canonicalEvents.filter((item) => item.provider === "usgs")) {
      const rec = event.id.replace(/^usgs:/, "");
      assert.ok(!events.has(rec), ctx(`duplicate snapshot event ${rec}`));
      events.set(rec, { mag: event.metadata.magnitude, lon: event.longitude, lat: event.latitude });
    }
    return { events, changeCursor: body.changeCursor };
  }

  function adoptCursor(cursor) {
    const parsed = parseUsgsCursor(cursor);
    assert.equal(parsed.kind, "valid", ctx(`cursor ${cursor}`));
    follower.cursor = cursor;
    follower.epoch = parsed.epoch;
    follower.pos = parsed.id;
  }

  async function snapshot() {
    const { events, changeCursor } = await fetchSnapshot();
    for (const rec of RECS) {
      const expected = records[rec].cur;
      assert.deepEqual(events.get(rec) || null, expected ? { mag: expected.mag, lon: expected.lon, lat: expected.lat } : null,
        ctx(`snapshot event ${rec}`));
    }
    assert.equal(changeCursor, encodeUsgsCursor(epoch, high), ctx("snapshot changeCursor"));
    follower.view = new Map(RECS.map((rec) => [rec, events.get(rec) || null]));
    adoptCursor(changeCursor);
  }

  function predict409(cursor) {
    const parsed = parseUsgsCursor(cursor);
    if (parsed.kind === "incompatible") return "cursor-version-changed";
    if (parsed.kind === "valid" && parsed.epoch !== epoch) return "cursor-epoch-changed";
    const position = parsed.kind === "valid" ? parsed.id : floor;
    if (position < floor) return "cursor-expired";
    if (position > high) return "cursor-ahead-of-database";
    return null;
  }

  async function requestChanges(cursor, limit) {
    const query = cursor == null ? `limit=${limit}` : `cursor=${encodeURIComponent(cursor)}&limit=${limit}`;
    const response = await createChangesResponse(new Request(`https://local.test/api/changes?${query}`), { db });
    return { status: response.status, body: await response.json() };
  }

  function check409(body, predicted) {
    assert.equal(body.error, "resync-required", ctx("409 error"));
    assert.ok(REASONS_409.has(body.reason), ctx(`409 reason ${body.reason} not in contract set`));
    assert.equal(body.reason, predicted, ctx("409 reason matches the model"));
    assert.equal(body.snapshotUrl, "/api/events", ctx("409 snapshotUrl"));
    bump(stats.status409, body.reason);
  }

  async function poll(limit) {
    const predicted = predict409(follower.cursor);
    const { status, body } = await requestChanges(follower.cursor, limit);
    if (predicted) {
      assert.equal(status, 409, ctx(`expected 409 ${predicted}, got ${status}`));
      check409(body, predicted);
      await snapshot();
      return { changes: 0, resynced: true };
    }
    assert.equal(status, 200, ctx(`poll status ${status} ${JSON.stringify(body)}`));
    assert.equal(body.mode, "stored-usgs", ctx("poll mode"));
    const page = log.filter((row) => row.id > follower.pos && row.id <= high);
    const expected = page.slice(0, limit);
    assert.deepEqual(body.changes.map((change) => change.id), expected.map((row) => `usgs:${row.rec}:${row.id}`), ctx("change page ids"));
    assert.equal(body.hasMore, page.length > limit, ctx("hasMore"));
    assert.equal(body.nextCursor, encodeUsgsCursor(epoch, expected.length ? expected.at(-1).id : follower.pos), ctx("nextCursor"));
    for (const change of body.changes) {
      const row = log.find((item) => `usgs:${item.rec}:${item.id}` === change.id);
      const model = outbox.find((item) => item.id === row.outboxId);
      assert.equal(change.eventId, `usgs:${row.rec}`, ctx("change eventId"));
      assert.equal(change.kind, model.kind, ctx("change kind"));
      const retained = !revisions.get(model.revisionId).redacted && !revisions.get(model.revisionId).withdrawn;
      const previousRetained = model.previousRevisionId != null
        && !revisions.get(model.previousRevisionId).redacted && !revisions.get(model.previousRevisionId).withdrawn;
      assert.equal(change.evidenceStatus, retained || previousRetained ? "retained" : "expired", ctx("change evidenceStatus"));
    }
    const changed = new Set(body.changes.map((change) => change.eventId.replace(/^usgs:/, "")));
    if (changed.size) {
      // Re-read each changed event from the /api/events read model.
      const { events } = await fetchSnapshot();
      for (const rec of changed) follower.view.set(rec, events.get(rec) || null);
    }
    adoptCursor(body.nextCursor);
    return { changes: body.changes.length, resynced: false };
  }

  // NoSilentMiss, evaluated against the live tables.
  async function checkNoSilentMiss() {
    const state = await feedState();
    if (!(follower.epoch === state.epoch && state.floor <= follower.pos && follower.pos <= state.high)) return;
    stats.silentChecks += 1;
    const current = await liveCurrent();
    const above = (await db.query(
      "SELECT DISTINCT source_record_id FROM lm_change_log WHERE source_id = 'usgs' AND change_id > $1", [follower.pos],
    )).rows.map((row) => row.source_record_id);
    const pending = (await db.query(
      "SELECT outbox_id::int AS id, source_record_id FROM lm_outbox WHERE source_id = 'usgs' AND dispatched_at IS NULL",
    )).rows;
    for (const rec of RECS) {
      const live = current.get(rec);
      const liveValue = live ? { mag: live.mag, lon: live.lon, lat: live.lat } : null;
      const viewValue = follower.view.get(rec) ?? null;
      if (sameValue(viewValue, liveValue)) continue;
      const covered = above.includes(rec)
        || pending.some((row) => row.source_record_id === rec && outbox.find((item) => item.id === row.id).material);
      assert.ok(covered, ctx(`NoSilentMiss: follower shows ${show(viewValue)} for ${rec}, database has ${show(liveValue)}, `
        + `cursor ${follower.pos} accepted and nothing above it or pending`));
    }
  }

  // -------------------------------------------------------------- actions
  function nextUpdated() {
    lastUpdated = Math.max(lastUpdated + 1000, clock);
    return lastUpdated;
  }

  function featureFor(rec, spec) {
    return {
      type: "Feature", id: rec,
      properties: {
        mag: spec.withdrawn ? null : spec.mag, time: T0, updated: spec.updated,
        status: spec.withdrawn ? "deleted" : "automatic", place: `Golden fixture ${rec}`,
        title: spec.withdrawn ? `Withdrawn ${rec}` : spec.title,
        url: `https://earthquake.usgs.gov/earthquakes/eventpage/${rec}`,
      },
      geometry: spec.withdrawn ? null : { type: "Point", coordinates: [spec.lon, spec.lat, 10] },
    };
  }

  function freshValue(rec) {
    const [lon, lat] = BASES[rec];
    return { mag: pick(MAGS), lon: lon + pick(OFFSETS), lat: lat + pick(OFFSETS) };
  }

  function planFor(rec) {
    const model = records[rec];
    const options = [];
    if (model.cur) options.push("material-magnitude", "material-band", "material-epicenter", "immaterial-title", "immaterial-title");
    else options.push("new", "new");
    if (model.currentUpdated != null) options.push("out-of-order");
    if (model.lastFeature) options.push("repeat");
    options.push("withdraw");
    const op = pick(options);
    const base = model.lastFeature;
    titleSerial += 1;
    const title = (mag) => `M ${mag} golden ${rec} revision ${titleSerial}`;
    switch (op) {
      case "new": {
        const value = freshValue(rec);
        return { op, spec: { ...value, title: title(value.mag), updated: nextUpdated() } };
      }
      case "material-magnitude": {
        const mag = round1(Math.max(0.5, base.mag + pick([-0.3, -0.1, 0.1, 0.3])));
        return { op, spec: { ...base, mag, title: title(mag), updated: nextUpdated() } };
      }
      case "material-band": {
        const mag = round1(base.mag < 5 ? base.mag + 3 : base.mag - 3);
        return { op, spec: { ...base, mag, title: title(mag), updated: nextUpdated() } };
      }
      case "material-epicenter": {
        const [lon, lat] = BASES[rec];
        let next = { lon: base.lon, lat: base.lat };
        while (next.lon === base.lon && next.lat === base.lat) next = { lon: lon + pick(OFFSETS), lat: lat + pick(OFFSETS) };
        return { op, spec: { ...base, ...next, title: title(base.mag), updated: nextUpdated() } };
      }
      case "immaterial-title":
        return { op, spec: { ...base, title: `${title(base.mag)} (title only)`, updated: nextUpdated() } };
      case "out-of-order": {
        const value = freshValue(rec);
        return { op, spec: { ...value, title: title(value.mag), updated: model.currentUpdated - 1 - int(900) } };
      }
      case "repeat":
        return { op, spec: { ...base } };
      case "withdraw":
        return { op, spec: { withdrawn: true, updated: nextUpdated() } };
      default:
        throw new Error(op);
    }
  }

  function hashKey(rec, spec) {
    return JSON.stringify([rec, !!spec.withdrawn, spec.updated, spec.withdrawn ? null : [spec.mag, spec.lon, spec.lat, spec.title]]);
  }

  async function collect() {
    const count = pick(profile.feedSizes);
    const shuffled = [...RECS];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const other = int(index + 1);
      [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
    }
    const chosen = shuffled.slice(0, count);
    const plans = chosen.map((rec) => ({ rec, ...planFor(rec) }));
    where.action = `collect[${plans.map((plan) => `${plan.rec}:${plan.op}`).join(",") || "empty"}]`;
    const result = await commitUsgsFeed(db, {
      jobId: `golden:${seed}:${where.step}`,
      feed: { type: "FeatureCollection", features: plans.map((plan) => featureFor(plan.rec, plan.spec)) },
      retrievedAt: new Date(clock).toISOString(),
      processedAt: new Date(clock).toISOString(),
    });
    assert.equal(result.status, "committed", ctx("collect status"));
    let newRevisions = 0;
    let promoted = 0;
    for (const { rec, op, spec } of plans) {
      const model = records[rec];
      model.lastSeen = clock;
      const revisionId = nextRevisionId; // ON CONFLICT DO NOTHING still draws an identity value
      nextRevisionId += 1;
      const key = hashKey(rec, spec);
      if (hashes.has(key)) { stats.duplicates += 1; continue; }
      hashes.add(key);
      newRevisions += 1;
      const withdrawn = Boolean(spec.withdrawn);
      revisions.set(revisionId, {
        rec, retrievedAt: clock, withdrawn, redacted: false,
        value: withdrawn ? null : { mag: spec.mag, lon: spec.lon, lat: spec.lat },
      });
      if (model.currentUpdated != null && spec.updated < model.currentUpdated) { stats.outOfOrder += 1; continue; }
      assert.notEqual(op, "out-of-order", ctx("out-of-order revision must not be promoted"));
      const previousRevisionId = model.currentRevisionId;
      const prev = model.cur ? { mag: model.cur.mag, lon: model.cur.lon, lat: model.cur.lat } : null;
      model.currentRevisionId = revisionId;
      model.currentUpdated = spec.updated;
      if (withdrawn) model.cur = null;
      else {
        model.cur = { revisionId, mag: spec.mag, lon: spec.lon, lat: spec.lat };
        model.lastFeature = { mag: spec.mag, lon: spec.lon, lat: spec.lat, title: spec.title, updated: spec.updated };
      }
      // Collect(r, v) in the spec: withdrawing an absent record writes nothing.
      // Materiality is decided at commit; an immaterial row is closed at commit.
      if (!withdrawn || prev != null) {
        const next = model.cur ? { mag: model.cur.mag, lon: model.cur.lon, lat: model.cur.lat } : null;
        const material = !sameValue(prev, next);
        outbox.push({
          id: nextOutboxId, rec, revisionId, previousRevisionId,
          kind: withdrawn ? "withdrawn" : previousRevisionId == null ? "created" : "corrected",
          createdAt: clock, dispatchedAt: material ? null : clock, expired: false, prev, next, material,
        });
        nextOutboxId += 1;
        if (!material) stats.immaterialSuppressed += 1;
      }
      promoted += 1;
    }
    assert.equal(result.newRevisionCount, newRevisions, ctx("newRevisionCount"));
    assert.equal(result.promotedCount, promoted, ctx("promotedCount"));
  }

  async function revisionLabel(revisionId) {
    return (await db.query("SELECT event_json->>'severityLabel' AS label FROM lm_observation_revisions WHERE revision_id = $1",
      [revisionId])).rows[0].label;
  }

  async function dispatch(limit) {
    where.action = `dispatch(limit=${limit})`;
    const pending = outbox.filter((row) => row.dispatchedAt == null).slice(0, limit);
    // Classification inputs must be read before dispatch (labels of intact revisions).
    const expectations = [];
    for (const row of pending) {
      const previous = row.previousRevisionId == null ? null : revisions.get(row.previousRevisionId);
      const previousRedacted = Boolean(previous?.redacted);
      // Materiality is the spec's Material(e): the visible value before the
      // commit differs from the value after it. Redacting the previous revision
      // later cannot change that answer.
      let reason = null;
      if (row.material) {
        if (row.kind === "created") reason = "new-source-record";
        else if (row.kind === "withdrawn") reason = "source-withdrawal";
        // The previous value was absent at commit (withdrawn or redacted), or its
        // evidence is gone now: the band cannot be compared, so the reason is the
        // neutral one.
        else if (row.prev == null || previous.withdrawn || previousRedacted) reason = "source-correction";
        else {
          const [before, after] = [await revisionLabel(row.previousRevisionId), await revisionLabel(row.revisionId)];
          reason = before !== after ? "severity-band-change"
            : row.prev.mag !== row.next.mag ? "magnitude-correction" : "epicenter-correction";
        }
      }
      expectations.push({ row, expectEmit: row.material, reason });
    }
    const result = await dispatchUsgsOutbox(db, { limit, now: new Date(clock).toISOString() });
    assert.equal(result.processed, pending.length, ctx("dispatch processed"));
    const ids = pending.map((row) => row.id);
    const emitted = ids.length ? (await db.query(
      `SELECT change_id::int AS id, outbox_id::int AS outbox_id, source_record_id, change_kind, material_reason
       FROM lm_change_log WHERE outbox_id = ANY($1::bigint[]) ORDER BY change_id`, [ids],
    )).rows : [];
    let expectedId = high + 1; // no rollbacks here, so the identity has no gaps
    for (const { row, expectEmit, reason } of expectations) {
      const change = emitted.find((item) => item.outbox_id === row.id);
      if (expectEmit) assert.ok(change, ctx(`material outbox ${row.id} ${row.kind} ${show(row.prev)} -> ${show(row.next)} not surfaced`));
      else assert.equal(change, undefined, ctx(`immaterial outbox ${row.id} ${row.kind} ${show(row.prev)} -> ${show(row.next)} surfaced as ${change?.material_reason}`));
      if (change) {
        assert.equal(change.id, expectedId, ctx("change ids are consecutive in outbox order"));
        assert.equal(change.source_record_id, row.rec, ctx("change record"));
        assert.equal(change.change_kind, row.kind, ctx("change kind"));
        assert.equal(change.material_reason, reason, ctx(`material_reason for outbox ${row.id}`));
        expectedId += 1;
        log.push({ id: change.id, outboxId: row.id, rec: row.rec, committedAt: clock });
        high = Math.max(high, change.id);
        stats.surfaced += 1;
      }
      row.dispatchedAt = clock;
    }
    assert.equal(result.surfaced, emitted.length, ctx("dispatch surfaced count"));
    return result.processed;
  }

  async function retention() {
    where.action = "retention";
    const cutoff = clock - RETENTION_DAYS * DAY;
    const limit = 200;
    const revisionWork = [...revisions.entries()]
      .filter(([id, item]) => item.retrievedAt < cutoff && !item.withdrawn && !item.redacted
        && (id !== records[item.rec].currentRevisionId || records[item.rec].lastSeen < cutoff))
      .sort((a, b) => a[1].retrievedAt - b[1].retrievedAt || a[0] - b[0]);
    const pendingWork = outbox.filter((row) => row.dispatchedAt == null && row.createdAt < cutoff);
    const prefix = [];
    for (const row of log) {
      if (row.committedAt >= cutoff) break;
      prefix.push(row.id);
    }
    assert.ok(revisionWork.length <= limit && pendingWork.length <= limit && prefix.length <= limit, ctx("test stays within one retention batch"));
    let pendingExpired = pendingWork.length;
    for (const row of pendingWork) Object.assign(row, { dispatchedAt: clock, expired: true });
    let currentEvents = 0;
    for (const [id, item] of revisionWork) {
      for (const row of outbox.filter((o) => o.revisionId === id && o.dispatchedAt == null)) {
        Object.assign(row, { dispatchedAt: clock, expired: true });
        pendingExpired += 1;
      }
      if (id === records[item.rec].currentRevisionId) {
        currentEvents += 1;
        records[item.rec].cur = null;
        stats.redactedCurrent += 1;
      } else stats.redactedPrevious += 1;
      item.redacted = true;
    }
    if (prefix.length) {
      const last = prefix.at(-1);
      log.splice(0, prefix.length);
      floor = Math.max(floor, last);
      stats.trims += 1;
    }
    const rotate = pendingExpired > 0 || currentEvents > 0;
    const report = await cleanupUsgsRetention(db, { now: new Date(clock).toISOString(), batchLimit: limit, execute: true });
    assert.deepEqual(
      { revisions: report.revisions, currentEvents: report.currentEvents, pendingExpired: report.pendingExpired,
        changesRemoved: report.changesRemoved, more: report.more, rotated: report.cursorEpochRotated },
      { revisions: revisionWork.length, currentEvents, pendingExpired, changesRemoved: prefix.length, more: false, rotated: rotate },
      ctx("retention report"),
    );
    const state = await feedState();
    if (rotate) {
      assert.notEqual(state.epoch, epoch, ctx("retention rotated the epoch"));
      epoch = state.epoch;
      stats.rotations += 1;
    } else {
      assert.equal(state.epoch, epoch, ctx("retention kept the epoch"));
    }
  }

  async function probe() {
    // Forged cursors exercise the two 409 reasons a single follower cannot reach without a restore.
    where.action = "probe";
    const legacy = "c1.MQ";
    const ahead = encodeUsgsCursor(epoch, high + 1 + int(5));
    for (const cursor of [legacy, ahead]) {
      const predicted = predict409(cursor);
      const { status, body } = await requestChanges(cursor, 50);
      assert.equal(status, 409, ctx(`probe ${cursor}`));
      check409(body, predicted);
    }
    const fromFloor = await requestChanges(null, 200);
    assert.equal(fromFloor.status, 200, ctx("cursorless poll"));
    assert.deepEqual(fromFloor.body.changes.map((change) => change.id), log.slice(0, 200).map((row) => `usgs:${row.rec}:${row.id}`),
      ctx("cursorless poll starts at the floor"));
  }

  async function edges() {
    // Off-by-one guard on every cursor boundary: just below and at the floor,
    // at and just past the high mark, and the previous epoch. Each must get
    // exactly the model's answer, so an expired cursor is never served.
    const cursors = [encodeUsgsCursor(epoch, floor), encodeUsgsCursor(epoch, high), encodeUsgsCursor(epoch, high + 1)];
    if (floor > 0) cursors.push(encodeUsgsCursor(epoch, floor - 1));
    if (epoch > 1) cursors.push(encodeUsgsCursor(epoch - 1, floor));
    for (const cursor of cursors) {
      const predicted = predict409(cursor);
      const { status, body } = await requestChanges(cursor, 1);
      assert.equal(status, predicted ? 409 : 200, ctx(`edge cursor ${cursor}: expected ${predicted ?? "200"}, got ${status} ${body.reason ?? ""}`));
      if (predicted) assert.equal(body.reason, predicted, ctx(`edge cursor ${cursor} reason`));
    }
  }

  // ----------------------------------------------------------------- run
  try {
    // The stored snapshot carries a changeCursor only once a collection has
    // written lm_collection_health, so the follower starts after an empty feed.
    where.action = "initial-empty-collect";
    await commitUsgsFeed(db, { jobId: `golden:${seed}:0`, feed: { type: "FeatureCollection", features: [] },
      retrievedAt: new Date(clock).toISOString(), processedAt: new Date(clock).toISOString() });
    await snapshot();
    await checkDatabase();
    let offlineUntil = 0;
    for (where.step = 1; where.step <= STEPS; where.step += 1) {
      const advance = pick([0, 0, 15 * 60000, HOUR, 2 * HOUR, 4 * HOUR, 12 * HOUR]);
      if (clock + advance - T0 <= MAX_SPAN) await setClock(clock + advance);
      // The follower sometimes goes quiet (a backgrounded tab) so its cursor can
      // fall behind a retention trim or an epoch rotation.
      if (where.step >= offlineUntil && rand() < profile.offline) offlineUntil = where.step + 10 + int(30);
      const online = where.step >= offlineUntil;
      const roll = rand();
      let action;
      if (roll < profile.collect) { action = "collect"; await collect(); }
      else if (roll < profile.dispatch) { action = "dispatch"; await dispatch(pick(profile.dispatchLimits)); }
      else if (roll < profile.retention) { action = "retention"; await retention(); }
      else if (roll < profile.poll && !online) { action = "offline"; where.action = "offline"; }
      else if (roll < profile.snapshot) { action = "snapshot"; where.action = "snapshot"; await snapshot(); }
      else if (roll < profile.poll) { action = "poll"; where.action = "poll"; await poll(pick([1, 2, 50])); }
      else { action = "probe"; await probe(); }
      bump(stats.actions, action);
      await checkDatabase();
      await checkNoSilentMiss();
      await edges();
    }

    // Drain: dispatch everything, poll until quiet, then the follower must match exactly.
    where.action = "drain";
    while (outbox.some((row) => row.dispatchedAt == null)) {
      await dispatch(50);
      await checkDatabase();
      await checkNoSilentMiss();
    }
    for (let rounds = 0; ; rounds += 1) {
      assert.ok(rounds < 100, ctx("drain poll did not settle"));
      const result = await poll(50);
      await checkNoSilentMiss();
      if (!result.resynced && result.changes === 0) break;
    }
    const current = await liveCurrent();
    for (const rec of RECS) {
      const live = current.get(rec);
      assert.deepEqual(follower.view.get(rec) ?? null, live ? { mag: live.mag, lon: live.lon, lat: live.lat } : null,
        ctx(`eventual consistency for ${rec}`));
    }
    const fmt = (bag) => Object.entries(bag).map(([key, value]) => `${key}=${value}`).join(" ") || "none";
    console.log(`seed=${seed} profile=${profileName} steps=${STEPS} span=${((clock - T0) / DAY).toFixed(1)}d actions{${fmt(stats.actions)}} `
      + `409s{${fmt(stats.status409)}} changes=${stats.surfaced} high=${high} floor=${floor} rotations=${stats.rotations} trims=${stats.trims} `
      + `redacted{current=${stats.redactedCurrent} previous=${stats.redactedPrevious}} immaterialSuppressed=${stats.immaterialSuppressed} `
      + `outOfOrder=${stats.outOfOrder} duplicates=${stats.duplicates} noSilentMissChecks=${stats.silentChecks}`);
    return stats;
  } finally {
    await db.close();
  }
}

const started = Date.now();
const totals = { reasons: new Set(), silentChecks: 0, rotations: 0, trims: 0 };
const template = await migratedTemplate();
try {
  for (const [seed, profile] of SEEDS) {
    const stats = await runSeed(template, seed, PROFILES[profile], profile);
    Object.keys(stats.status409).forEach((reason) => totals.reasons.add(reason));
    totals.silentChecks += stats.silentChecks;
    totals.rotations += stats.rotations;
    totals.trims += stats.trims;
  }
} finally {
  await template.close();
}
// The seeds must actually exercise the paths the model covers.
for (const reason of REASONS_409) assert.ok(totals.reasons.has(reason), `no seed produced a 409 ${reason}`);
assert.ok(totals.rotations > 0 && totals.trims > 0 && totals.silentChecks > 0, "seeds did not exercise retention and NoSilentMiss");
console.log(`Change-feed golden e2e passed: ${SEEDS.length} seeds x ${STEPS} steps in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
