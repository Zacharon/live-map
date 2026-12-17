import { createForecastResponse } from "../../src/api/forecast-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => {
  return withPublicApiGuard(request, () => createForecastResponse(request));
};
