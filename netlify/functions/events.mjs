import { withBriefOption } from "../../src/api/events-brief.js";
import { createEventsResponse } from "../../src/api/events-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => withPublicApiGuard(request, async () =>
  withBriefOption(request, await createEventsResponse(request, { env: process.env })));
