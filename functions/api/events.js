import { withBriefOption } from "../../src/api/events-brief.js";
import { guardApiRequest } from "../../src/api/rate-limit.js";

function installCloudflareEnv(env) {
  if (!env || typeof env !== "object") return;
  const currentProcess = globalThis.process || {};
  globalThis.process = {
    ...currentProcess,
    env: {
      ...currentProcess.env,
      ...env,
    },
  };
}

export async function onRequest(context) {
  // Same body and rate limits as the Worker and Netlify routes, before any provider work.
  const guardResponse = guardApiRequest(context.request, context.env || {});
  if (guardResponse) return guardResponse;
  installCloudflareEnv(context.env);
  // Load shared code after context.env is installed because provider modules may
  // inspect server-only environment during initialization in both runtimes.
  const { createEventsResponse } = await import("../../src/api/events-response.js");
  return withBriefOption(context.request, await createEventsResponse(context.request, {
    env: context.env,
    runtimeMode: "cloudflare-pages-function",
  }));
}
