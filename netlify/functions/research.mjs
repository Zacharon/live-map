// Research data for the Markets workspace (SEC financials, screener, insiders, macro, quotes); see docs/RESEARCH.md.
// The platform-reported address (context.ip) gates owner-only quotes.
import { createResearchResponse } from "../../src/api/research-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request, context) => withPublicApiGuard(request, () => createResearchResponse(request, { context }));
