import { createHistoryResponse } from "../../src/api/feeds-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => withPublicApiGuard(request, () => createHistoryResponse(request));
