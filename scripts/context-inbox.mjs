import {
  withPublicApiGuard,
  parseJson,
  jsonRequestErrorResponse,
} from "../netlify/functions/lib/response.mjs";
import { maxCipherBytes } from "../src/lib/impact-engine/connector.js";
export function inbox(now = Date.now) {
  const pairs = new Map();
  return (request) =>
    withPublicApiGuard(request, async () => {
      const answer = (status, data) =>
        Response.json(data, { status, headers: { "cache-control": "no-store" } });
      const token = request.headers.get("authorization");
      if (!/^Bearer [a-f0-9]{64}$/.test(token)) return answer(401, { error: "pair-first" });
      for (const [k, v] of pairs) if (v.until <= now()) pairs.delete(k);
      const pair = pairs.get(token);
      if (request.method === "PUT") {
        if (request.headers.get("origin") !== new URL(request.url).origin)
          return answer(403, { error: "local-only" });
        if (!pair && pairs.size >= 12) return answer(429, { error: "busy" });
        if (!pair) pairs.set(token, { until: now() + 300000 });
        return answer(200, { until: pairs.get(token).until });
      }
      if (!pair) return answer(403, { error: "pairing-expired" });
      if (request.method === "GET") return answer(200, { message: pair.message ?? null });
      if (request.method === "DELETE") {
        pairs.delete(token);
        return answer(200, { status: "removed" });
      }
      if (request.method !== "POST") return answer(405, { error: "unsupported" });
      let body;
      try {
        body = await parseJson(request);
      } catch (err) {
        return jsonRequestErrorResponse(err) || answer(400, { error: "invalid-body" });
      }
      if (
        !/^[a-f0-9]{24}$/.test(body.iv) ||
        !/^[a-f0-9]+$/.test(body.data) ||
        body.data.length % 2 ||
        body.data.length < 32 ||
        body.data.length > 2 * maxCipherBytes ||
        typeof body.iv !== "string" ||
        typeof body.data !== "string"
      )
        return answer(400, { error: "encrypted-proposal-required" });
      if (pair.until <= now() || pairs.get(token) !== pair) return answer(403, { error: "pairing-expired" });
      if (pair.message && (pair.message.iv !== body.iv || pair.message.data !== body.data))
        return answer(409, { error: "already-used" });
      pair.message = { iv: body.iv, data: body.data };
      return answer(202, { status: "awaiting-owner-review", until: pair.until });
    });
}
