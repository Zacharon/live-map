// Loopback only. Exercise real page, Web Crypto and IndexedDB in a disposable profile.
import assert from "node:assert/strict";
import { launch } from "./golden/lib/browser.mjs";
import { startSite } from "./golden/lib/site.mjs";
const site = await startSite({
  apiOverride: (url) =>
    url.pathname === "/api/impact-feeds"
      ? Response.json({ data: { reports: [], events: [] }, sourceStatus: {} })
      : undefined,
});
const page = await launch();
try {
  await page.addInitScript(`window.calls=[];const realFetch=window.fetch;
    window.fetch=(url,options)=>{window.calls.push(JSON.stringify([String(url),options?.body]));return realFetch(url,options);};`);
  await page.size(1366, 768);
  const url = site.origin + "/impact.html";
  await page.go(url);
  await page.click("#profile");
  await page.waitFor('!document.querySelector("#unlock").hidden');
  await page.click("#guestLocal");
  await page.waitFor('!document.querySelector("#settings").hidden');
  assert.equal(await page.evaluate('document.querySelector("#backup").hidden'), true);
  await page.click("#lock");
  await page.waitFor(
    'document.querySelector("#submitProfile").textContent==="Create profile" && !document.querySelector("#unlock").hidden',
  );
  await page.click("#dismiss");
  for (const [name, count] of Object.entries({ jfk: 2, principal: 2, quake: 2, hormuz: 1 })) {
    await page.click("[data-case=" + name + "]");
    assert.equal(await page.evaluate("__LIVE_MAP__.matches.length"), count);
    assert.equal(await page.evaluate("__LIVE_MAP__.scenario"), name);
    await page.click("#clear");
    assert.equal(await page.evaluate("__LIVE_MAP__.matches.length"), 0);
  }
  await page.click("#profile");
  await page.waitFor('!document.querySelector("#unlock").hidden');
  assert.equal(await page.evaluate('document.querySelector("#submitProfile").textContent'), "Create profile");
  await page.evaluate(
    'document.querySelector("#profileName").value="private_name_marker";document.querySelector("#pass").value="synthetic-test-passphrase";document.querySelector("#confirmPass").value="synthetic-wrong-passphrase"',
  );
  await page.click("#submitProfile");
  await page.waitFor('document.querySelector("#message").textContent.includes("do not match")');
  await page.evaluate('document.querySelector("#confirmPass").value="synthetic-test-passphrase"');
  await page.click("#unlock button");
  await page.waitFor('!document.querySelector("#settings").hidden');
  await page.evaluate(`const form=document.querySelector('[data-add=zones]');
    for(const [key,val] of Object.entries({name:"private_zone_marker",lat:12.34567,lon:-50,radius:21}))form.elements[key].value=val;
    form.requestSubmit();`);
  await page.waitFor('document.querySelector("#assets").innerText.includes("private_zone_marker")');
  await page.evaluate(
    `localStorage.setItem("liveMapPlaceWatches",JSON.stringify([{name:"Watch fixture",lat:35,lon:140,radiusKm:100}]));document.querySelector("#importWatches").closest("details").open=true;`,
  );
  await page.click("#importWatches");
  await page.waitFor('document.querySelector("#proposed").textContent.includes("Watch fixture")');
  assert.equal(
    await page.evaluate('document.querySelector("#assets").textContent.includes("Watch fixture")'),
    false,
  );
  await page.click("#accept");
  await page.waitFor('document.querySelector("#assets").textContent.includes("Watch fixture")');
  await page.click("#viewImpact");
  assert.equal(await page.evaluate("__LIVE_MAP__.mode"), "personal");
  await page.click("#health");
  await page.waitFor('document.querySelector("#sourcesPanel").open');
  await page.click("#closeSources");
  await page.click("#refresh");
  assert.equal(
    await page.evaluate(
      "/private_name_marker|private_zone_marker|synthetic-test-passphrase|12[.]34567/.test(JSON.stringify([calls,__LIVE_MAP__,localStorage]))",
    ),
    false,
  );
  const result = await page.evaluate(`(async()=>{
    const {unlock}=await import("/src/lib/impact-engine/vault.js");
    const a=await unlock("synthetic-test-passphrase"),b=await unlock("synthetic-test-passphrase");
    const backup=await a.backup();
    if (backup.includes("private_")) throw Error("Unencrypted backup");
    sessionStorage.setItem("testBackup",backup);
    const value=a.value,receipt=await a.save(value,"fixture save");
    value.profile.zones[0].name="mutated";receipt.revision=0;
    let conflict=false;
    try{await b.save(b.value,"stale");}catch{conflict=true;}
    return [a.value.profile.zones[0].name,a.value.receipts.at(-1).revision,conflict];
  })()`);
  assert.deepEqual(result, ["private_zone_marker", 4, true]);
  await page.go(url);
  await page.click("#profile");
  await page.waitFor('document.querySelector("#submitProfile").textContent === "Unlock profile"');
  await page.evaluate('document.querySelector("#pass").value="synthetic-test-passphrase"');
  await page.click("#unlock button");
  await page.waitFor('document.querySelector("#assets").innerText.includes("private_zone_marker")');
  await page.click("#lock");
  await page.click("#dismiss");
  assert.equal(await page.evaluate('document.body.innerText.includes("private_zone_marker")'), false);
  const restored = await page.evaluate(`(async()=>{
    const {unlock}=await import("/src/lib/impact-engine/vault.js");
    const backup=sessionStorage.getItem("testBackup");
    await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase("live-map-personal");r.onsuccess=resolve;r.onerror=reject});
    let rejected=false;
    try{await unlock("incorrect-passphrase",{action:"restore",backup})}catch{rejected=true}
    const a=await unlock("synthetic-test-passphrase",{action:"restore",backup});
    return [rejected,a.value.name,a.value.profile.zones[0].name];
  })()`);
  assert.deepEqual(restored, [true, "private_name_marker", "private_zone_marker"]);
  await page.addInitScript(
    'const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type==="webgl2"?null:get.call(this,type,...args)}',
  );
  await page.size(390, 844, true);
  await page.go(url);
  assert.equal(await page.evaluate("__LIVE_MAP__.renderer"), "2D");
  await page.click("#simBtn");
  await page.click("[data-case=jfk]");
  assert.equal(await page.evaluate("__LIVE_MAP__.matches.length"), 2);
  assert.deepEqual(page.errors, []);
  console.log(
    "PASS scenarios, create, saved watches, source dialog, reload, restore, wrong passphrase, privacy, lock, mobile fallback",
  );
} finally {
  await site.close();
  await page.close();
}
