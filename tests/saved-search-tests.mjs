import test from "node:test";
import assert from "node:assert/strict";
import { MAX_SEARCHES, markSeen, matches, readSaved, readSearch, sameSearch, searchName, unseen } from "../src/searches/search.js";

const KYIV = { name: "Kyiv", country: "Ukraine", lat: 50.43, lon: 30.52 };
const row = (id, extra = {}) => ({ id, title: "Magnitude 5.0 earthquake", where: "Erciş, Turkey", kind: "earthquake", severity: "medium", lat: 39, lon: 43, ...extra });
const news = (id, outlets, extra = {}) => row(id, { title: "Drone strike hits Kyiv", where: "Kyiv", kind: "attack", severity: "unknown", lat: 50.4, lon: 30.5, news: { outlets, reports: [{ title: "Embassy damaged by drone" }] }, ...extra });
const search = (extra = {}) => readSearch({ words: "", kinds: [], min: 0, place: null, km: null, ...extra });

test("Words, kinds, seriousness and place all have to fit", () => {
  assert.ok(matches(search({ words: "ercis" }), row("a")), "accents do not matter");
  assert.ok(matches(search({ words: "earthq turkey" }), row("a")), "every word, by its start");
  assert.equal(matches(search({ words: "quake" }), row("a")), false);
  assert.ok(matches(search({ words: "embassy" }), news("n", 1)), "the other headlines count");
  assert.equal(matches(search({ kinds: ["flood"] }), row("a")), false);
  assert.ok(matches(search({ min: 2 }), row("a")));
  assert.equal(matches(search({ min: 3 }), row("a")), false);
  assert.ok(matches(search({ place: KYIV, km: 50 }), news("n", 1)));
  assert.equal(matches(search({ place: KYIV, km: 50 }), row("a")), false);
  assert.equal(matches(search({ place: KYIV, km: 50 }), news("n", 1, { lat: null, lon: null })), false, "a country is not near a town");
});

test("News has no rating, so serious means widely reported", () => {
  assert.equal(matches(search({ min: 3 }), news("n", 2)), false);
  assert.ok(matches(search({ min: 3 }), news("n", 3)));
  assert.equal(matches(search({ min: 2 }), row("a", { severity: "unknown" })), false);
});

test("A search starts at none and counts only what came later", () => {
  const saved = markSeen({ ...search({ kinds: ["earthquake"] }), id: "abcdef12", alert: false, seen: [] }, [row("a"), news("n", 1)]);
  assert.deepEqual(saved.seen, ["a"]);
  assert.deepEqual(unseen(saved, [row("a"), row("b"), news("m", 1)]).map((one) => one.id), ["b"]);
  assert.deepEqual(markSeen(saved, [row("b")]).seen, ["b"], "reports that left the feed are dropped");
});

test("Stored text is checked before it is used", () => {
  for (const bad of ["", "{", "{}", "null", '[{"id":"abcdef12","place":{"name":"x"}}]', '[{"words":"x"}]', '[{"id":"<b>","words":"x"}]']) assert.deepEqual(readSaved(bad), [], bad);
  const [one] = readSaved(JSON.stringify([{ id: "abcdef12", words: "x\u202e", kinds: ["flood", "nope"], min: 9, alert: "yes", seen: [1, "a"], place: KYIV, km: 100, extra: 1 }]));
  assert.deepEqual(one, { words: "x", kinds: ["flood"], min: 0, place: KYIV, km: 100, id: "abcdef12", alert: false, seen: ["a"] });
  assert.equal(readSaved(JSON.stringify(Array.from({ length: 30 }, (_, n) => ({ id: `abcdef${n + 10}`, words: "x" })))).length, MAX_SEARCHES);
  assert.equal(readSearch({ place: KYIV, km: 3 }), null, "a circle needs a size we offer");
});

test("The name says what the search does", () => {
  assert.equal(searchName(search({ words: "drone", kinds: ["attack", "protest"], min: 3, place: KYIV, km: 250 })), "“drone”: Attacks and explosions, protests and unrest, high and up, within 250 km of Kyiv, Ukraine");
  assert.equal(searchName(search()), "All reports");
  assert.ok(sameSearch(search({ words: "a" }), { ...search({ words: "a" }), id: "abcdef12", seen: ["x"] }));
});
