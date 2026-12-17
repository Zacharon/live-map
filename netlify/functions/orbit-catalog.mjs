import { createOrbitCatalogResponse } from "../../src/api/orbit-catalog-response.js";
import { withPublicApiGuard } from "./lib/response.mjs";

// GET /api/orbit-catalog?group=<fixed group>. CelesTrak GP elements, cached per
// group for two hours as CelesTrak's usage policy asks. See docs/MOTION.md.
export default async (request) => {
  return withPublicApiGuard(request, () => createOrbitCatalogResponse(request));
};
