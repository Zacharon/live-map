// Widget registry: one place that lists every widget type and its default size.
import { commoditiesWidget, cryptoWidget, fxChartWidget, fxWidget, officialRatesWidget, treasuryWidget } from "./widgets-data.js";
import { backtestWidget, heatmapWidget, moversWidget, notesWidget, portfolioWidget, quotesWidget, watchlistWidget } from "./widgets-local.js";
import { calendarWidget, filingsWidget, hoursWidget, newsWidget, setupWidget } from "./widgets-info.js";
import { RESEARCH_SOURCES_DEFAULT, RESEARCH_WIDGETS } from "../research/widgets.js";

export const WIDGETS = [
  fxWidget, fxChartWidget, treasuryWidget, officialRatesWidget, cryptoWidget, commoditiesWidget, quotesWidget, watchlistWidget,
  heatmapWidget, moversWidget, hoursWidget, calendarWidget, filingsWidget, newsWidget, portfolioWidget, backtestWidget, notesWidget, setupWidget,
  ...RESEARCH_WIDGETS,
];
// Shown in the footer until a widget reports the exact source it used.
export const DEFAULT_SOURCES = {
  fx: { name: "Frankfurter / ECB reference rates", url: "https://frankfurter.dev" },
  "fx-chart": { name: "Frankfurter / ECB reference rates", url: "https://frankfurter.dev" },
  treasury: { name: "U.S. Department of the Treasury", url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve" },
  "official-rates": { name: "European Central Bank Data Portal", url: "https://data.ecb.europa.eu" },
  crypto: { name: "Public exchange market data (server-gated)" },
  commodities: { name: "U.S. CFTC Commitments of Traders", url: "https://publicreporting.cftc.gov" },
  ...RESEARCH_SOURCES_DEFAULT,
};
export const WIDGET_BY_TYPE = new Map(WIDGETS.map((w) => [w.type, w]));
export const CATALOG = Object.fromEntries(WIDGETS.map((w) => [w.type, { title: w.title, w: w.w, h: w.h, minW: w.minW, minH: w.minH }]));
