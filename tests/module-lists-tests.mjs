// The pages list the scripts they need, so a phone asks for all of them at once.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { LISTS, listedModules, staticModules, withModuleList } from "../scripts/build-module-lists.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

for (const target of LISTS) {
  test(`${target.page} lists the scripts that ${target.entry} loads`, () => {
    const listed = listedModules(read(target.page), target.list);
    const loaded = staticModules(target.entry);
    assert.ok(listed.includes(target.entry));
    assert.equal(new Set(listed).size, listed.length, "a script is listed twice");
    for (const file of listed) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${file} is listed and does not exist`);
    // A new import loads as before until the list is written again, so a gap is slower and not broken.
    // A listed script that is no longer used costs the visitor a download, so fewer of those are allowed.
    const missing = loaded.filter((file) => !listed.includes(file));
    const unused = listed.filter((file) => !loaded.includes(file));
    assert.ok(missing.length <= Math.max(5, loaded.length / 4) && unused.length <= 3,
      `Run node scripts/build-module-lists.mjs. Not listed: ${missing.join(", ") || "none"}. Listed and not loaded: ${unused.join(", ") || "none"}.`);
  });
}

test("the list writer finds every kind of static import and leaves import() out", () => {
  const sources = {
    "a.js": 'import x from "./b.js";\nimport {\n  y,\n} from "./dir/c.js";\nexport * from "./d.js";\nimport "./e.js";\nconst later = () => import("./later.js");\n',
    "dir/c.js": 'import { z } from "../f.js";\n',
  };
  assert.deepEqual(staticModules("a.js", (file) => sources[file] ?? ""), ["a.js", "b.js", "dir/c.js", "d.js", "e.js", "f.js"]);
});

test("writing a list again changes nothing", () => {
  const html = read("source-explorer.html");
  const target = LISTS.find(({ page }) => page === "source-explorer.html");
  const once = withModuleList(html, target);
  assert.equal(withModuleList(once, target), once);
});

test("boot.js asks for the same feed address the list page uses", () => {
  const used = /LIVE_URL = ['"]([^'"]+)/.exec(read("src/feeds/load.js"))[1];
  assert.ok(read("boot.js").includes(`"${used}"`), `boot.js must preload ${used}, or the reports are downloaded twice`);
});
