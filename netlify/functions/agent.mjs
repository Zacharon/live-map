// Server key mode for the Live Map agent. Off unless the owner configures it; see docs/AGENT.md.
import { withPublicApiGuard } from "./lib/response.mjs";
import { createAgentResponse } from "../../src/api/agent-response.js";

export default async (request, context) => {
  return withPublicApiGuard(request, () => createAgentResponse(request, globalThis.process?.env || {}, { context }));
};
