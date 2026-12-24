import { withBriefOption } from "../../src/api/events-brief.js";
import { createEventsResponse } from "../../src/api/events-response.js";
import { createMcpResponse } from "../../src/api/mcp-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => withPublicApiGuard(request, () => createMcpResponse(request, {
  env: process.env,
  async events(path) {
    const asked = new Request(new URL(path, request.url));
    return withBriefOption(asked, await createEventsResponse(asked, { env: process.env }));
  },
  async asset(path) {
    const response = await fetch(new URL(path, process.env.URL || request.url), { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  },
}));
