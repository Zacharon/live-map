import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPack } from "../src/profiles/pack.js";
import { MOST, STEP, expand, linksOf, namesThatFit, nodeOf, place, startGraph } from "../src/profiles/links.js";

const pack = readPack(JSON.parse(readFileSync("data/profiles/pack.json", "utf8")));
const row = (id, more = {}) => ({ id, kind: "attack", short: `Report ${id}`, severity: "unknown", at: 1, lat: 50, lon: 30, country: "UA", ...more });
const rows = [row("a"), row("b", { lat: 51 }), row("far", { lat: -30, country: "AU" }), row("sea", { lat: 0, lon: 0, country: null })];
const data = { pack, rows };
const to = (id) => linksOf(id, data).map((link) => link.to);

test("Links go both ways and say why", () => {
  assert.ok(to("country:UA").includes("country:PL") && to("country:PL").includes("country:UA"));
  assert.match(linksOf("country:UA", data).find((link) => link.to === "country:PL").reason, /share a border/);
  const nato = Object.keys(pack.organisations).find((id) => pack.organisations[id].name === "NATO");
  assert.ok(to("country:PL").includes(`org:${nato}`) && to(`org:${nato}`).includes("country:PL"));
  for (const [id, person] of Object.entries(pack.people)) for (const office of person.offices) assert.ok(to(`person:${id}`).includes(`country:${office.country}`));
});

test("Reports are linked by border and by distance, and nothing says one caused the other", () => {
  assert.deepEqual(to("event:a"), ["country:UA", "event:b"]);
  assert.match(linksOf("event:a", data)[1].reason, /apart\. Close is not cause/);
  assert.deepEqual(to("event:sea"), []);
  assert.ok(to("country:UA").includes("event:a") && !to("country:UA").includes("event:far"));
});

test("An unknown id has no node and no links", () => {
  for (const id of ["country:ZZ", "org:toString", "country:constructor", "person:constructor", "event:none", "nonsense", ""]) {
    assert.equal(nodeOf(id, data), null);
    assert.deepEqual(linksOf(id, data), []);
  }
  assert.deepEqual(startGraph("country:ZZ", data).nodes, []);
});

test("Opening adds a step at a time, keeps what is there and stops when full", () => {
  let graph = expand(startGraph("country:RU", data), "country:RU", data);
  assert.equal(graph.nodes.length, STEP + 1);
  assert.ok(graph.left > 0);
  const before = graph.nodes.map((node) => node.id);
  graph = expand(graph, "country:RU", data);
  assert.deepEqual(graph.nodes.slice(0, before.length).map((node) => node.id), before);
  assert.ok(graph.nodes.length > before.length);
  for (const id of ["country:CN", "country:FR", "country:DE", "country:TR", "country:UA", "country:PL"]) for (let i = 0; i < 4; i += 1) graph = nodeOf(id, data) ? expand(graph, id, data) : graph;
  assert.ok(graph.nodes.length <= MOST);
  assert.equal(new Set(graph.nodes.map((node) => node.id)).size, graph.nodes.length);
  const shown = new Set(graph.nodes.map((node) => node.id));
  assert.ok(graph.links.every((link) => shown.has(link.source) && shown.has(link.target) && link.reason));
  assert.equal(new Set(graph.links.map((link) => link.id)).size, graph.links.length);
});

test("Everything is placed inside the box, on a phone too", () => {
  for (const [width, height] of [[520, 490], [375, 420], [160, 120]]) {
    let graph = expand(startGraph("country:UA", data), "country:UA", data);
    let at = place(graph, { width, height });
    graph = expand(graph, "country:PL", data);
    at = place(graph, { width, height, start: at });
    assert.equal(at.size, graph.nodes.length);
    for (const { x, y } of at.values()) assert.ok(x >= 0 && x <= width && y >= 0 && y <= height, `${x},${y} in ${width}x${height}`);
  }
  assert.deepEqual([...place(startGraph("country:UA", data), { width: 400, height: 400 }).values()], [{ x: 200, y: 210 }]);
});

test("Names never cover each other, and the most important one is always there", () => {
  const at = new Map([["a", { x: 100, y: 100 }], ["b", { x: 110, y: 102 }], ["c", { x: 300, y: 100 }]]);
  assert.deepEqual([...namesThatFit(["b", "a", "c"], at, () => 60)], ["b", "c"]);
});
