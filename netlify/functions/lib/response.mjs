import {
  apiBodyLimitBytes,
  apiContentLength,
  guardApiRequest,
  jsonPayloadTooLargeResponse,
} from "../../../src/api/rate-limit.js";
import { BodyTooLargeError, readBoundedText } from "../../../src/api/request-body.js";
import { envelope } from "../../../src/api/envelope.js";

class PublicApiRequestError extends Error {
  constructor(response) {
    super("Invalid public API request");
    this.name = "PublicApiRequestError";
    this.response = response;
  }
}

export const jsonResponse = (data, { cacheControl = "public, max-age=60, s-maxage=60", ...options } = {}) =>
  envelope(data, { ...options, headers: { "cache-control": cacheControl } });

function runtimeEnv() {
  return globalThis.process?.env || {};
}

function jsonBadRequestResponse(message) {
  return Response.json(
    {
      error: "bad-request",
      message,
    },
    {
      status: 400,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    }
  );
}

export async function withPublicApiGuard(request, handler) {
  return guardApiRequest(request, runtimeEnv()) || handler();
}

export function jsonRequestErrorResponse(error) {
  return error instanceof PublicApiRequestError ? error.response : null;
}

export async function parseJson(request) {
  const env = runtimeEnv();
  const limitBytes = apiBodyLimitBytes(env);
  const declaredLength = apiContentLength(request);
  if (declaredLength != null && declaredLength > limitBytes) {
    throw new PublicApiRequestError(jsonPayloadTooLargeResponse());
  }

  let text;
  try {
    text = await readBoundedText(request, limitBytes);
  } catch (error) {
    throw error instanceof BodyTooLargeError ? new PublicApiRequestError(jsonPayloadTooLargeResponse()) : error;
  }
  if (!text.trim()) return {};

  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    throw new PublicApiRequestError(jsonBadRequestResponse("Malformed JSON request body."));
  }
}
