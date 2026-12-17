import { createWeatherResponse } from "../../src/api/weather-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => {
  return withPublicApiGuard(request, () => createWeatherResponse(request));
};
