import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { withPublicApiGuard, parseJson, jsonRequestErrorResponse } from "./lib/response.mjs";
import { profile } from "../../src/lib/impact-engine/index.js";
import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from "node:crypto";

const supported = new Set(["google", "github", "linkedin_oidc", "custom:chatgpt"]);
function providers(env) {
  if (
    !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.SUPABASE_URL) ||
    !env.SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_") ||
    !/^[a-f\d]{64}$/i.test(env.IMPACT_PROFILE_KEY)
  )
    return [];
  return [
    ...new Set(
      (env.IMPACT_OAUTH_PROVIDERS || "")
        .split(",")
        .map((x) => x.trim())
        .filter((x) => supported.has(x)),
    ),
  ];
}
function clientFor(request, env, headers) {
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { name: "__Host-impact", path: "/", secure: true, httpOnly: true, sameSite: "lax" },
    cookies: {
      getAll: () => parseCookieHeader(request.headers.get("cookie") || ""),
      setAll: (changes) => {
        for (const { name, value, options } of changes)
          headers.append(
            "Set-Cookie",
            serializeCookieHeader(name, value, {
              ...options,
              path: "/",
              httpOnly: true,
              secure: true,
              sameSite: "lax",
              maxAge: value ? 900 : 0,
            }),
          );
      },
    },
  });
}
function protect(secret, user) {
  const key = hkdfSync("sha256", Buffer.from(secret, "hex"), user, "live-map.profile.v1", 32);
  return {
    seal(value, revision) {
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(String(revision)));
      return Buffer.concat([
        iv,
        cipher.update(JSON.stringify(value)),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    },
    open(row) {
      const data = Buffer.from(row.payload, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      decipher.setAAD(Buffer.from(String(row.revision)));
      decipher.setAuthTag(data.subarray(-16));
      return JSON.parse(
        Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString(),
      );
    },
  };
}
export function account(request, env = process.env, makeClient = clientFor) {
  const url = new URL(request.url),
    action = url.searchParams.get("action") || "session";
  const headers = new Headers({
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    vary: "Cookie",
  });
  const answer = (value, status = 200) => Response.json(value, { status, headers });
  const redirect = (path) => {
    headers.set("location", path);
    return new Response(null, { status: 303, headers });
  };
  const auth = action === "login" || action === "callback";
  // Keep the same attempt budget on both aliases of the login function.
  const gate = auth
    ? new Request(new URL("/api/impact-account/" + action, url), {
        headers: request.headers,
        method: request.method,
      })
    : request;
  return withPublicApiGuard(
    gate,
    async () => {
      const enabled = providers(env);
      if (url.protocol !== "https:" || url.origin !== env.IMPACT_SITE_ORIGIN || !enabled.length)
        return answer({ providers: [], signedIn: false }, action === "session" ? 200 : 503);
      if (!["session", "login", "callback", "save", "logout"].includes(action)) return answer({}, 404);
      if (request.method !== (action === "callback" || action === "session" ? "GET" : "POST"))
        return answer({}, 405);
      if (
        request.method === "POST" &&
        (request.headers.get("origin") !== url.origin ||
          request.headers.get("content-type") !== "application/json")
      )
        return answer({}, 403);
      try {
        const db = makeClient(request, env, headers);
        const body = request.method === "POST" ? await parseJson(request) : {};
        if (action === "login") {
          if (!enabled.includes(body.provider)) return answer({}, 400);
          const { data, error } = await db.auth.signInWithOAuth({
            provider: body.provider,
            options: {
              redirectTo: url.origin + "/api/impact-account?action=callback",
              skipBrowserRedirect: true,
              ...(body.provider === "custom:chatgpt" ? { scopes: "openid profile email" } : {}),
            },
          });
          if (error || new URL(data.url).origin !== env.SUPABASE_URL) return answer({}, 503);
          return answer({ url: data.url });
        }
        if (action === "callback") {
          const code = url.searchParams.get("code");
          if (!code || code.length > 2048) return redirect("/impact.html#signin-failed");
          const { error } = await db.auth.exchangeCodeForSession(code);
          return redirect(error ? "/impact.html#signin-failed" : "/impact.html#profile");
        }
        if (action === "logout") {
          const { error } = await db.auth.signOut({ scope: "local" });
          return answer({}, error ? 503 : 200);
        }
        const {
          data: { user },
          error,
        } = await db.auth.getUser();
        if (error || !user || user.is_anonymous || !enabled.includes(user.app_metadata?.provider))
          return answer({ providers: enabled, signedIn: false }, action === "session" ? 200 : 401);
        const owner = user.id;
        const box = protect(env.IMPACT_PROFILE_KEY, owner);
        const table = db.from("live_map_profiles");
        if (action === "session") {
          const result = await table.select("revision,payload").eq("owner", owner).maybeSingle();
          if (result.error) return answer({}, 503);
          const row = result.data;
          return answer({
            signedIn: true,
            owner,
            revision: row?.revision || 0,
            profile: profile(row ? box.open(row) : {}),
          });
        }
        // Prevent a stale tab writing its old profile into a different signed-in account.
        if (body.owner !== owner) return answer({}, 409);
        const before = body.revision;
        if (!Number.isSafeInteger(before) || before < 0) return answer({}, 400);
        let value;
        try {
          value = profile(body.profile);
        } catch {
          return answer({}, 400);
        }
        const revision = before + 1,
          payload = box.seal(value, revision);
        const write =
          before === 0
            ? table.insert({ owner, payload, revision })
            : table.update({ payload, revision }).eq("owner", owner).eq("revision", before);
        const result = await write.select("revision").maybeSingle();
        if (result.error?.code === "23505" || (!result.error && !result.data)) return answer({}, 409);
        if (result.error) return answer({}, 503);
        return answer({ revision: result.data.revision });
      } catch (error) {
        return (
          jsonRequestErrorResponse(error) ||
          (action === "callback" ? redirect("/impact.html#signin-failed") : answer({}, 503))
        );
      }
    },
    { env: auth ? { ...env, API_RATE_LIMIT_REQUESTS: 5, API_RATE_LIMIT_WINDOW_SECONDS: 900 } : env },
  );
}
export default (request) => account(request);
