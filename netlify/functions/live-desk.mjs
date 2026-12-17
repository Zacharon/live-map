import { createLiveDeskResponse } from "../../src/api/live-desk-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => {
  return withPublicApiGuard(request, () => createLiveDeskResponse(request));
};
