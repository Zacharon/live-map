import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { account } from "../netlify/functions/impact-account.mjs";
import { searchHistory } from "../src/lib/feeds/history.js";
import { sources } from "../src/lib/feeds/server.js";
import { osintEvent } from "../src/lib/feeds/index.js";

const origin = "https://map.example";
const config = {
  IMPACT_SITE_ORIGIN: origin,
  IMPACT_OAUTH_PROVIDERS: "google,github,linkedin_oidc,custom:chatgpt,unknown",
  IMPACT_PROFILE_KEY: randomBytes(32).toString("hex"),
  SUPABASE_URL: "https://fixture.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_" + randomBytes(16).toString("hex"),
};
function req(action, body, from = origin) {
  return new Request(origin + "/api/impact-account?action=" + action, {
    method: body ? "POST" : "GET",
    headers: { origin: from, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}
test("guest mode, provider allowlist, managed PKCE start and secure cookie", async () => {
  const guest = await account(req("session"), {});
  assert.deepEqual(await guest.json(), { providers: [], signedIn: false });
  const response = await account(req("login", { provider: "github" }), config);
  assert.equal(response.status, 200);
  const address = new URL((await response.json()).url);
  assert.equal(address.origin, config.SUPABASE_URL);
  assert.equal(address.searchParams.get("provider"), "github");
  assert.ok(address.searchParams.get("code_challenge"));
  assert.equal(address.searchParams.get("redirect_to"), origin + "/api/impact-account?action=callback");
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.equal((await account(req("login", { provider: "password" }), config)).status, 400);
  assert.equal(
    (await account(req("login", { provider: "github" }, "https://another.example"), config)).status,
    403,
  );
});
test("OAuth owner-bound profile writes, encrypted storage, stale conflict and no key fields", async () => {
  let row = null;
  const client = () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: "fixture-owner", app_metadata: { provider: "google" } } },
      }),
    },
    from(table) {
      assert.equal(table, "live_map_profiles");
      return {
        select() {
          return this;
        },
        eq(field, value) {
          assert.equal(field, "owner");
          assert.equal(value, "fixture-owner");
          return this;
        },
        insert(data) {
          if (row) return { select: () => ({ maybeSingle: () => ({ error: { code: "23505" } }) }) };
          row = data;
          return this;
        },
        maybeSingle() {
          return { data: row };
        },
      };
    },
  });
  const data = {
    owner: "fixture-owner",
    revision: 0,
    profile: { dependencies: [{ name: "Private fixture", entity: "Private service" }] },
  };
  const send = (payload) => account(req("save", payload), config, client);
  assert.equal((await send({ ...data, owner: "other-owner" })).status, 409);
  assert.equal((await send({ ...data, profile: { keys: {} } })).status, 400);
  assert.equal((await send(data)).status, 200);
  assert.ok(!JSON.stringify(row).includes("Private"));
  assert.equal((await send(data)).status, 409);
  const response = await account(req("session"), config, client);
  assert.deepEqual((await response.json()).profile.dependencies, data.profile.dependencies);
  assert.match(response.headers.get("cache-control"), /no-store/);
});
test("dated public history, aliases, synthetic exclusion and filtering", () => {
  const now = Date.UTC(2026, 11, 13);
  const xml =
    "<rss><item><title>Microsoft 365 outage</title><link>https://example.com/report</link><pubDate>Tue, 01 Dec 2026 14:00:00 GMT</pubDate></item></rss>";
  const report = osintEvent(sources["office-news"][1](xml)[0]);
  const rows = [
    report,
    { ...report, scope: "simulation", sourceUrl: null },
    { ...report, title: "Principal Financial update", sourceUrl: "https://example.com/other" },
    { ...report, title: "School principal hired", sourceUrl: "https://example.com/school" },
  ];
  assert.equal(searchHistory(rows, "office", 14, now).length, 1);
  assert.equal(searchHistory(rows, "office", 7, now).length, 0);
  assert.equal(searchHistory(rows, "principle", 30, now).length, 1);
  assert.equal(searchHistory(rows, "Microsoft 365 outages", 30, now)[0].title, report.title);
  assert.equal(searchHistory(rows, "office", 30, now - 15 * 86400000).length, 0);
});
