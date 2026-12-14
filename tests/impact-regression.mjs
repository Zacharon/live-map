import { test } from "node:test";
import assert from "node:assert/strict";
import { osintEvent, feeds, projectReports, replayBuffer, HOUR } from "../src/lib/feeds/index.js";
import { profile, match, scenario, near, calendar } from "../src/lib/impact-engine/index.js";
import { derive, seal, unseal } from "../src/lib/impact-engine/vault.js";
import { pairing } from "../src/lib/impact-engine/connector.js";
import { inbox } from "../scripts/context-inbox.mjs";
import { feedCache, sources } from "../src/lib/feeds/server.js";
import { catalog, orbits } from "../src/lib/feeds/orbits.js";
import { normalizeNwsAlert, stormMotion } from "../src/data/providers/nws.js";
const now = Date.UTC(2026, 11, 13, 12);
test("projections reject missing shapes, fallback geography and unsafe links", () => {
  assert.throws(() => projectReports({}));
  for (const adapter of Object.values(feeds)) assert.throws(() => adapter.parse({ data: null }));
  for (const g of [
    null,
    { type: "Polygon", coordinates: [null] },
    { type: "Point", coordinates: [null, 0] },
    { type: "Point", coordinates: [181, 0] },
  ]) {
    const e = osintEvent({
      provider: "nws-alerts",
      geometry: g,
      latitude: 39,
      longitude: -98,
      sourceUrl: "javascript:void(0)",
    });
    assert.equal(e.point, null);
    assert.equal(e.severity, null);
    assert.equal(e.timestamp, null);
    assert.equal(e.sourceUrl, null);
  }
  const e = osintEvent({ latitude: 0, longitude: 0, severity: 0, confidence: 0 });
  assert.deepEqual(e.point, [0, 0]);
  assert.equal(e.severity, 0);
  assert.equal(e.confidence, 0);
  for (const [id, [, parse]] of Object.entries(sources))
    assert.throws(() => parse("<html>Service error</html>"), id);
  assert.deepEqual(catalog("not elements"), []);
});
test("NWS adapter to canonical projection to polygon with holes, edge and radius", () => {
  const geometry = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
        [0, 0],
      ],
      [
        [1, 1],
        [2, 1],
        [2, 2],
        [1, 2],
        [1, 1],
      ],
    ],
  };
  const result = normalizeNwsAlert(
    {
      id: "https://api.weather.gov/alerts/test",
      geometry,
      properties: { event: "Severe thunderstorm", sent: new Date(now).toISOString() },
    },
    new Date(now),
  );
  const [e] = projectReports({ canonicalEvents: [result.event] });
  assert.equal(near([1.5, 1.5], e, 1), false);
  assert.equal(near([2.1, 1], e, 1), true);
  assert.equal(near([4.03, 2], e, 5), true);
  assert.equal(near([4.03, 2], e, 1), false);
  assert.equal(match({ zones: [{ name: "Office", point: [3, 3], radius: 1 }] }, [e], now).length, 1);
});
test("entity names need word boundaries and evidence is qualified", () => {
  const p = profile({ dependencies: [{ name: "Retirement", entity: "Principal" }] });
  const e = osintEvent({ title: "Principal service", startedAt: now, provider: "cisa-kev" });
  assert.match(match(p, [e], now)[0].reason, /No evidence/);
  assert.equal(match(p, [{ ...e, title: "Principality" }], now).length, 0);
  for (const [name, count] of Object.entries({ principal: 2, jfk: 2, quake: 2, hormuz: 1 })) {
    const s = scenario(name, now);
    assert.equal(match(s.profile, s.events, now).length, count);
    assert.equal(match(s.profile, s.events, now - HOUR).length, 0);
    assert.ok(s.events.every((r) => r.scope === "simulation" && !r.sourceUrl));
  }
});
test("arrival must overlap stop and lookahead limits exclude later flights", () => {
  const s = scenario("jfk", now),
    stop = s.events[1],
    f = s.profile.flights[0];
  assert.equal(match({ flights: [{ ...f, from: "LAX", to: "JFK" }] }, [stop], now).length, 0);
  assert.equal(match({ flights: [f], lookahead: 1 }, [stop], now - 60000).length, 0);
  assert.throws(() => profile({ zones: [{ name: "blank", point: [null, 0], radius: 1 }] }));
  assert.throws(() => profile({ accountNumber: "not accepted" }));
  const p = calendar(
    "BEGIN:VEVENT\nSUMMARY:AA123 JFK-LAX\nDTSTART:20261213T130000Z\nDTEND:20261213T190000Z\nEND:VEVENT",
  );
  assert.equal(match(p, [stop], now).length, 1);
});
test("snapshots do not backdate edits and retrospective mode is explicit", () => {
  const b = replayBuffer();
  b.add(2000, [{ timestamp: 1000, title: "earlier" }]);
  b.add(3000, [{ timestamp: 1000, title: "later" }]);
  assert.deepEqual(b.at(1500), []);
  assert.equal(b.at(1500, true)[0].title, "later");
  assert.equal(b.at(2500)[0].title, "earlier");
  assert.equal(b.at(3000)[0].title, "later");
});
test("extra feeds coalesce, revalidate by ETag, and use explicit stale fallback and backoff", async () => {
  let clock = now,
    calls = 0;
  const read = feedCache(
    async (url, init) => {
      calls++;
      if (calls === 1) return new Response("[]", { headers: { etag: "v1" } });
      assert.equal(init.headers["if-none-match"], "v1");
      return new Response(null, { status: calls === 2 ? 304 : 429 });
    },
    () => clock,
  );
  await Promise.all([read("donki"), read("donki")]);
  assert.equal(calls, 1);
  clock += HOUR;
  assert.equal((await read("donki")).cached, true);
  clock += HOUR;
  assert.equal((await read("donki")).stale, true);
  assert.equal((await read("donki")).ok, false);
  assert.equal(calls, 3);
  clock += HOUR;
  assert.equal((await read("donki")).next, clock + 2 * HOUR);
  assert.throws(() => read("unknown"));
});
test("encrypted vault context is authenticated against its revision", async () => {
  const key = await derive(crypto.randomUUID(), crypto.getRandomValues(new Uint8Array(16)));
  const sealed = await seal(key, { private: "marker" }, 1);
  assert.equal((await unseal(key, sealed)).private, "marker");
  await assert.rejects(unseal(key, { ...sealed, revision: 2 }));
});
test("paired transfers are bounded, expire, and remain proposals", async () => {
  let clock = now;
  const receive = inbox(() => clock),
    pair = await pairing(),
    url = "http://127.0.0.1:8796/api/ingest/personal-context";
  const req = (method, body) =>
    new Request(url, { method, headers: { ...pair.headers, origin: new URL(url).origin }, body });
  assert.equal((await receive(new Request(url))).status, 401);
  assert.equal((await receive(req("PUT"))).status, 200);
  const p = scenario("principal", now).profile,
    data = await pair.encode(p);
  assert.ok(!JSON.stringify(data).includes("Principal"));
  const post = async (d) => receive(req("POST", JSON.stringify(d)));
  assert.equal((await post(data)).status, 202);
  assert.equal((await post(data)).status, 202);
  assert.equal((await post(await pair.encode(p))).status, 409);
  assert.deepEqual(await pair.decode((await (await receive(req("GET"))).json()).message), p);
  await assert.rejects(
    pair.encode({
      dependencies: Array.from({ length: 60 }, () => ({ name: "é".repeat(80), entity: "é".repeat(80) })),
    }),
    /8000/,
  );
  clock += 300001;
  assert.equal((await post(data)).status, 403);
  await receive(req("PUT"));
  const pending = post(data);
  clock += 300001;
  assert.equal((await pending).status, 403);
});
test("SGP4 sample keeps epoch and 90-minute ground track separate from observed data", () => {
  const sats = catalog(
    "ISS\n1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992\n2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442",
  );
  assert.equal(sats.length, 1);
  assert.equal(orbits(sats, sats[0].epoch)[0].track.length, 91);
  assert.deepEqual(orbits(sats, now), []);
});

test("NWS CAP motion uses the reported FROM bearing and signed coordinates", () => {
  const motion = stormMotion("2026-12-13T10:05:00-05:00...storm...062DEG...16KT...30.62,-90.82 30.4,-90.91");
  assert.equal(motion.heading, 242);
  assert.deepEqual(motion.point, [-90.82, 30.62]);
  assert.equal(stormMotion("unknown"), null);
});

test("FAA adapter only reads ground stop programs, and keeps missing airport geography unknown", () => {
  const xml =
    "<AIRPORT_STATUS_INFORMATION><Update_Time>Sun Dec 13 10:33:37 2026 GMT</Update_Time><Ground_Stop_List><Program><ARPT>JFK</ARPT><Reason>Weather</Reason></Program><Program><ARPT>XYZ</ARPT></Program></Ground_Stop_List><Ground_Delay_List><Program><ARPT>LAX</ARPT></Program></Ground_Delay_List></AIRPORT_STATUS_INFORMATION>";
  const rows = sources.faa[1](xml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].metadata.airport, "JFK");
  assert.equal(osintEvent(rows[1]).point, null);
});
