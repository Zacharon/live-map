import { COUNTRIES, resolveCountryQuery } from "../../src/data/countries.js";
import { jsonResponse, withPublicApiGuard } from "./lib/response.mjs";

const SOURCE_STATUS = { countrySeed: { status: "operational", count: COUNTRIES.length } };

export default async (request) => {
  return withPublicApiGuard(request, () => {
    const query = resolveCountryQuery(new URL(request.url).searchParams.get("country"));
    switch (query.kind) {
      case "all":
        return jsonResponse(COUNTRIES, { sourceStatus: SOURCE_STATUS, warnings: [] });
      case "country":
        return jsonResponse(query.country, { sourceStatus: SOURCE_STATUS, warnings: [] });
      case "unknown":
        return jsonResponse(null, { status: 404, sourceStatus: SOURCE_STATUS, warnings: [`Unknown country ${query.requested}`] });
      default:
        throw new TypeError(`Unhandled country query ${JSON.stringify(query)}`);
    }
  });
};
