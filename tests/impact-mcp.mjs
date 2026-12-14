import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { pairing } from "../src/lib/impact-engine/connector.js";
const url = "http://127.0.0.1:8796/api/ingest/personal-context";
async function connect(code) {
  const client = new Client({ name: "live-map-local-check", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["scripts/impact-mcp.mjs"],
      env: code ? { LIVE_MAP_PAIRING: code } : {},
    }),
  );
  return client;
}
const publicClient = await connect();
try {
  const names = (await publicClient.listTools()).tools.map((t) => t.name);
  assert.deepEqual(names.sort(), ["search_reports", "source_status"]);
  for (const keyword of ["office", "principle"]) {
    const data = JSON.parse(
      (await publicClient.callTool({ name: "search_reports", arguments: { keyword } })).content[0].text,
    );
    assert.ok(data.hits.length > 0);
    console.log(keyword, data.hits.length, data.hits[0].at);
  }
} finally {
  await publicClient.close();
}
const pair = await pairing();
assert.equal(
  (await fetch(url, { method: "PUT", headers: { ...pair.headers, origin: new URL(url).origin } })).status,
  200,
);
const paired = await connect(pair.code);
try {
  const input = { dependencies: [{ name: "Sample service", entity: "Example company" }] };
  const answer = await paired.callTool({ name: "propose_context", arguments: { profile: input } });
  assert.equal(JSON.parse(answer.content[0].text).status, "awaiting-owner-review");
  const { message } = await (await fetch(url, { headers: pair.headers })).json();
  assert.deepEqual((await pair.decode(message)).dependencies, input.dependencies);
  console.log("PASS public search and encrypted pending proposal using actual MCP stdio");
} finally {
  await paired.close();
  await fetch(url, { method: "DELETE", headers: pair.headers });
}
