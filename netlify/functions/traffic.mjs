import { createTrafficResponse } from "../../src/api/traffic-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => {
  return withPublicApiGuard(request, () => createTrafficResponse(request));
};
