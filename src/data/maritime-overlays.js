/**
 * Distinct maritime products: reference geometry, historical density, dated activity.
 * Historical density is not live traffic. Port totals are not ocean pixels.
 */

import { SYNTHETIC_FORMAT_FIXTURE, densityUiLabel } from "../map/overlay-labels.js";

export const SHIPPING_DENSITY_META = {
  id: "world-bank-shipping-density-fixture",
  title: SYNTHETIC_FORMAT_FIXTURE,
  observationPeriod: { start: "2015-01-01", end: "2021-02-28" },
  license: "CC BY 4.0 (reference product, not this fixture)",
  attribution: densityUiLabel(),
  live: false,
  fixture: true,
  unit: "illustrative overlay cells — not source measurements",
};
