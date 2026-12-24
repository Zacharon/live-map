import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../markets-workspace.css", import.meta.url), "utf8");
// Returns the bodies of every block whose prelude matches.
const blocks = (prelude) => {
  const out = [];
  for (let i = css.indexOf(prelude); i >= 0; i = css.indexOf(prelude, i + 1)) {
    const start = css.indexOf("{", i);
    let depth = 0;
    for (let j = start; j < css.length; j++) { if (css[j] === "{") depth++; else if (css[j] === "}" && --depth === 0) { out.push(css.slice(start, j)); break; } }
  }
  return out.join("\n");
};

test("phones and coarse pointers get 44 px toolbar and widget-header targets", () => {
  const narrowOrCoarse = blocks("@media (max-width:720px), (pointer:coarse)");
  assert.match(narrowOrCoarse, /\.mw-bar :is\(button, select, input\) \{min-height:44px\}/);
  assert.match(narrowOrCoarse, /\.mw-bar button \{min-width:44px/);
  assert.match(blocks("@container mw (max-width:720px)"), /\.mw-tools button \{min-width:44px;min-height:44px/);
  assert.match(blocks("@media (pointer:coarse)"), /\.mw-tools button \{min-width:44px;min-height:44px/);
  assert.doesNotMatch(css, /min-height:34px/, "the old 34 px phone size is gone");
});

test("desktop density is unchanged", () => {
  assert.match(css, /\n\.mw button \{padding:4px 10px;min-height:30px;cursor:pointer\}/);
  assert.match(css, /\n\.mw-tools button \{min-height:26px;padding:1px 7px;font-size:12px\}/);
});
