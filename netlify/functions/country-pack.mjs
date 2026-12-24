import { createCountryPackResponse } from "../../src/api/country-pack-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

export default async (request) => withPublicApiGuard(request, () => createCountryPackResponse(request));
