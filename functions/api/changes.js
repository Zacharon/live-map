import { createChangesResponse } from "../../src/api/changes-response.js";
import { guardApiRequest } from "../../src/api/rate-limit.js";

export async function onRequest(context) {
  const guardResponse = guardApiRequest(context.request, context.env || {});
  if (guardResponse) return guardResponse;
  return createChangesResponse(context.request, { env: context.env });
}
