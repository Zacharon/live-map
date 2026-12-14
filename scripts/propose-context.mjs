import { pairing } from "../src/lib/impact-engine/connector.js";
if (!process.env.LIVE_MAP_PAIRING) throw Error("Set LIVE_MAP_PAIRING for this process.");
const pair = await pairing(process.env.LIVE_MAP_PAIRING);
let input = "";
for await (const part of process.stdin) {
  input += part;
  if (input.length > 16000) throw Error("Proposal too large.");
}
const body = JSON.stringify(await pair.encode(JSON.parse(input)));
const response = await fetch("http://127.0.0.1:8796/api/ingest/personal-context", {
  method: "POST",
  redirect: "error",
  headers: pair.headers,
  body,
});
console.log(response.status, await response.text());
if (!response.ok) process.exitCode = 1;
