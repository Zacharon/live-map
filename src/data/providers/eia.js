import { createNormalizedEvent } from "../../events/normalized-event.js";
import { requireList } from "../../events/value-semantics.js";
import { EIA_DATASETS } from "./finance-commodity-config.js";
import { createSeriesObservation, numericChange, observationNumber } from "./finance-records.js";

export const EIA_BASE_URL = "https://api.eia.gov/v2";

function seriesFacets(dataset) {
  return dataset.facets || { series: dataset.seriesId };
}

function matchesDataset(dataset, row) {
  return row && Object.entries(seriesFacets(dataset)).every(([key, value]) => row[key] === value);
}

function comparable(dataset, record, previous) {
  if (!record || !previous) return false;
  if ((record.units || record["value-units"]) !== (previous.units || previous["value-units"])) return false;
  // Direct callers can supply an ordered pair for a single known dataset
  // without per-row identifiers or dates. Never infer a date for those rows.
  const fields = Object.keys(seriesFacets(dataset));
  const implicit = !dataset.facets && fields.every(key => record[key] == null && previous[key] == null);
  if (!implicit && !(matchesDataset(dataset, record) && matchesDataset(dataset, previous))) return false;
  const start = previous.period || previous.date;
  const end = record.period || record.date;
  return (!start && !end) || Date.parse(start) < Date.parse(end);
}

export function classifyEiaRecord(dataset, record, previousRecord = null) {
  const value = observationNumber(record?.value);
  const previousValue = comparable(dataset, record, previousRecord) ? observationNumber(previousRecord.value) : null;
  const { change, changePercent } = numericChange(value, previousValue);
  const materialByAbs = Number.isFinite(change) && Number.isFinite(dataset.materialChange) && Math.abs(change) >= dataset.materialChange;
  const materialByPct = Number.isFinite(changePercent) && Number.isFinite(dataset.materialPercentChange) && Math.abs(changePercent) >= dataset.materialPercentChange;
  // Different publication dates across periods do not establish a revision.
  const material = materialByAbs || materialByPct;
  return {
    datasetId: dataset.id,
    seriesId: record?.series || dataset.seriesId,
    commodity: dataset.commodity,
    type: material ? dataset.type : "official-energy-observation",
    period: record?.period || record?.date,
    value,
    previousValue,
    change,
    changePercent,
    units: record?.units || record?.["value-units"] || dataset.units,
    publishedAt: record?.updated || record?.period || record?.date,
    revisedAt: null,
    sourceUrl: `https://www.eia.gov/opendata/browser/${dataset.route}`,
    material,
  };
}

export function normalizeEiaRecord(dataset, record, previousRecord = null, now = new Date()) {
  const signal = classifyEiaRecord(dataset, record, previousRecord);
  const observation = createSeriesObservation({
    domain: "commodity-supply-chain",
    category: "energy",
    type: signal.type,
    seriesId: signal.seriesId,
    occurredAt: signal.period,
    publishedAt: signal.publishedAt,
    updatedAt: signal.revisedAt || signal.publishedAt,
    value: signal.value,
    previousValue: signal.previousValue,
    change: signal.change,
    changePercent: signal.changePercent,
    units: signal.units,
    sourceName: "U.S. Energy Information Administration",
    sourceUrl: signal.sourceUrl,
    geographic: false,
    metadata: signal,
  });
  if (!signal.material) return { event: null, observation, errors: [] };
  const result = createNormalizedEvent({
    id: `eia:${signal.datasetId}:${signal.seriesId}:${signal.period}`,
    provider: "eia",
    providerEventId: `${signal.datasetId}:${signal.period}`,
    domain: "commodity-supply-chain",
    category: "commodity",
    type: signal.type,
    subtype: signal.commodity,
    title: `${signal.commodity}: ${signal.type.replace(/-/g, " ")}`,
    description: `EIA reported ${signal.value ?? "missing"} ${signal.units || ""} for ${signal.seriesId}. This is an official data signal and does not claim market causality.`,
    geographic: false,
    mapDisplayStatus: "not-mapped",
    nonGeographicReason: "EIA series observations are official time-series records; only facility or regional grid records should be mapped.",
    startedAt: signal.period || null,
    updatedAt: signal.revisedAt || signal.publishedAt || null,
    ingestedAt: now,
    severity: 58,
    confidence: 90,
    status: "monitoring",
    sourceName: "U.S. Energy Information Administration",
    sourceUrl: signal.sourceUrl,
    sourceType: "Official",
    sourcePublishedAt: signal.publishedAt || null,
    tags: ["EIA", signal.commodity, signal.seriesId, signal.type],
    metadata: {
      ...signal,
      recordKind: "event",
      observation,
      verificationStatus: "primary-confirmed",
      coordinateMethod: "not applicable",
      severityReason: "Severity reflects configured commodity-signal rules, not verified market impact.",
      details: {
        Dataset: signal.datasetId,
        Series: signal.seriesId,
        Commodity: signal.commodity,
        Value: signal.value ?? "Missing",
        Previous: signal.previousValue ?? "Missing",
        Change: signal.change ?? "Unknown",
        Units: signal.units || "Unknown",
      },
    },
  });
  return { event: result.valid ? result.event : null, observation, errors: result.errors };
}

export async function fetchEiaEvents(context = {}) {
  const apiKey = (context.env ?? globalThis?.process?.env ?? {}).EIA_API_KEY;
  if (!apiKey) {
    return {
      events: [],
      rejected: [],
      observations: [],
      status: "configuration-required",
      warnings: ["EIA_API_KEY is required before EIA can be queried."],
      safeError: "EIA is not configured. Add EIA_API_KEY in server environment variables.",
      requestAttempted: false,
    };
  }
  const now = new Date(context.now);
  const events = [];
  const rejected = [];
  const observations = [];
  let wrongAnswer = null;
  for (const dataset of (context.eiaDatasets || EIA_DATASETS).slice(0, 10)) {
    const params = new URLSearchParams({
      api_key: apiKey, frequency: dataset.frequency, "data[0]": "value",
      "sort[0][column]": "period", "sort[0][direction]": "desc", length: "2",
    });
    for (const [key, value] of Object.entries(seriesFacets(dataset))) params.set(`facets[${key}][]`, value);
    const payload = await context.fetchJson(`${EIA_BASE_URL}/${dataset.route}?${params}`, "EIA API");
    let listed = [];
    try { listed = requireList(payload?.response?.data, "EIA"); } catch (error) { wrongAnswer = error; }
    const [latest, previous] = listed;
    if (!matchesDataset(dataset, latest) || !Number.isFinite(Date.parse(latest.period || latest.date))) {
      rejected.push({ id: dataset.id, errors: ["Missing or mismatched EIA observation"] });
      continue;
    }
    // Network data must always identify both rows. The dated latest row also
    // requires a strictly earlier date on the prior row for a comparison.
    const result = normalizeEiaRecord(dataset, latest, matchesDataset(dataset, previous) ? previous : null, now);
    observations.push(result.observation);
    const state = await context.providerStateStore?.get?.("eia", dataset.id);
    if (state?.lastDatasetUpdate === latest.updated && state?.lastObservationValue === String(latest.value) && !result.event) continue;
    if (result.event) events.push(result.event);
    await context.providerStateStore?.update?.("eia", dataset.id, {
      lastObservationDate: latest.period || latest.date,
      lastObservationValue: String(latest.value),
      lastDatasetUpdate: latest.updated || latest.period || latest.date,
    });
  }
  // One bad series leaves the others standing. When none could be read, the source is down.
  if (wrongAnswer && !observations.length) throw wrongAnswer;
  return { events, rejected, observations, receivedCount: observations.length, status: rejected.length ? "degraded" : undefined };
}
