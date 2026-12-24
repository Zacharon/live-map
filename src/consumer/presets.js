import { CATEGORIES } from "../config.js";

export const CONSUMER_PRESETS = {
  explore: {
    id: "explore",
    label: "Global overview",
    dashboard: "primary",
    domains: [],
    layers: ['conflict','earthquake','wildfire','storm','volcano','flood','finance','cyber','infrastructure','humanitarian','other'],
    minimumSeverity: "low",
    verificationStatuses: ["reported", "corroborated", "primary-confirmed"],
    recordKinds: ["event"],
    timeWindow: 24,
    aviationEnabled: false,
    maritimeEnabled: false,
  },
  breaking: { id: "breaking", label: "Breaking Now", dashboard: "primary", domains: [], layers: [], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 24, aviationEnabled: false, maritimeEnabled: false },
  weather: { id: "weather", label: "Severe Weather", dashboard: "primary", domains: ["weather"], layers: ["storm", "flood"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 72, aviationEnabled: false, maritimeEnabled: false },
  disasters: { id: "disasters", label: "Weather & Hazards", dashboard: "primary", domains: ["natural-disaster", "weather"], layers: ["earthquake", "wildfire", "volcano", "flood", "storm"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  conflicts: { id: "conflicts", label: "Conflicts", dashboard: "primary", domains: ["conflict-security"], layers: ["conflict", "infrastructure"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  cyber: { id: "cyber", label: "Cyber & Outages", dashboard: "technology", domains: ["technology-cyber", "infrastructure"], layers: ["cyber", "infrastructure"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  markets: { id: "markets", label: "Markets & Energy", dashboard: "finance", domains: ["finance-markets", "commodity-supply-chain", "infrastructure"], layers: ["finance", "infrastructure"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event", "observation"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  flights: { id: "flights", label: "Flights", dashboard: "primary", domains: ["aviation", "weather", "infrastructure"], layers: ["infrastructure", "storm"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event", "moving-object"], timeWindow: 24, aviationEnabled: true, maritimeEnabled: false },
  ships: { id: "ships", label: "Ships", dashboard: "commodity", domains: ["maritime", "commodity-supply-chain", "infrastructure"], layers: ["infrastructure", "conflict"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event", "moving-object"], timeWindow: 72, aviationEnabled: false, maritimeEnabled: true },
  positive: { id: "positive", label: "Positive News", dashboard: "happy", domains: ["positive-development"], layers: ["humanitarian", "other"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event", "discovery-lead"], timeWindow: 720, aviationEnabled: false, maritimeEnabled: false },
  "strategic-watch": { id: "strategic-watch", label: "Strategic Watch", dashboard: "primary", domains: [], layers: [], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints" },
  "red-sea": { id: "red-sea", label: "Red Sea", dashboard: "commodity", domains: ["maritime", "conflict-security", "infrastructure"], layers: ["conflict", "infrastructure"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "bab-el-mandeb", chokepointFilters: { region: "Red Sea", sort: "priority" } },
  hormuz: { id: "hormuz", label: "Hormuz", dashboard: "commodity", domains: ["maritime", "conflict-security", "commodity-supply-chain"], layers: ["conflict", "infrastructure"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "strait-of-hormuz", chokepointFilters: { region: "Persian Gulf", sort: "priority" } },
  suez: { id: "suez", label: "Suez / East Med", dashboard: "commodity", domains: ["maritime", "infrastructure", "commodity-supply-chain"], layers: ["infrastructure", "conflict"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "suez-canal", chokepointFilters: { region: "Eastern Mediterranean", sort: "priority" } },
  panama: { id: "panama", label: "Panama", dashboard: "commodity", domains: ["maritime", "infrastructure", "weather"], layers: ["infrastructure", "flood", "storm"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "panama-canal", chokepointFilters: { region: "Caribbean", sort: "priority" } },
  malacca: { id: "malacca", label: "Malacca", dashboard: "commodity", domains: ["maritime", "infrastructure", "commodity-supply-chain"], layers: ["infrastructure", "conflict"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "strait-of-malacca", chokepointFilters: { region: "Southeast Asia", sort: "priority" } },
  "south-china-sea": { id: "south-china-sea", label: "South China Sea", dashboard: "commodity", domains: ["maritime", "conflict-security", "infrastructure"], layers: ["conflict", "infrastructure"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "south-china-sea", chokepointFilters: { region: "East Asia", sort: "priority" } },
  "arctic-routes": { id: "arctic-routes", label: "Arctic Routes", dashboard: "commodity", domains: ["maritime", "weather", "natural-disaster"], layers: ["storm", "infrastructure"], minimumSeverity: "low", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 720, aviationEnabled: false, maritimeEnabled: false, activeArea: "chokepoints", chokepointId: "northern-sea-route", chokepointFilters: { region: "Arctic", sort: "priority" } },
  "infrastructure-disruptions": { id: "infrastructure-disruptions", label: "Infrastructure", dashboard: "primary", domains: ["infrastructure"], layers: ["infrastructure", "cyber"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  "humanitarian-watch": { id: "humanitarian-watch", label: "Humanitarian", dashboard: "primary", domains: ["humanitarian", "natural-disaster", "conflict-security"], layers: ["humanitarian", "conflict", "flood", "storm"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
  "economic-energy": { id: "economic-energy", label: "Economic & Energy", dashboard: "finance", domains: ["finance-markets", "commodity-supply-chain", "infrastructure"], layers: ["finance", "infrastructure"], minimumSeverity: "medium", verificationStatuses: ["reported", "corroborated", "primary-confirmed"], recordKinds: ["event", "observation"], timeWindow: 168, aviationEnabled: false, maritimeEnabled: false },
};

export const PRESET_ORDER = ["strategic-watch", "red-sea", "hormuz", "suez", "panama", "malacca", "south-china-sea", "arctic-routes", "disasters", "conflicts", "infrastructure-disruptions", "humanitarian-watch", "economic-energy", "flights", "ships", "positive"];

export function severitySetFromMinimum(severities, minimumSeverity = "high") {
  const threshold = severities[minimumSeverity]?.score ?? severities.high.score;
  return new Set(Object.entries(severities).filter(([, value]) => value.score >= threshold).map(([key]) => key));
}

function sameItems(actual, expected) {
  return actual.size === expected.length && expected.every((item) => actual.has(item));
}

// The chip lights up only while the domain and layer filters in effect are the
// preset's own. Otherwise "Conflicts" could sit lit above a weather list.
export function shownPresetId(selectedId, filters) {
  const preset = CONSUMER_PRESETS[selectedId];
  if (!preset || !sameItems(filters.domains, preset.domains)) return null;
  const layers = preset.layers.length ? preset.layers : Object.keys(CATEGORIES);
  return sameItems(filters.categories, layers) ? selectedId : null;
}

export function presetById(id) {
  return CONSUMER_PRESETS[id] || CONSUMER_PRESETS.explore;
}
