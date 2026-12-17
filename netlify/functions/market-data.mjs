import { createMarketDataResponse } from "../../src/api/market-data-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => withPublicApiGuard(request, () => createMarketDataResponse(request));
