/**
 * Authority comes from vetted registry metadata and explicit claim scope,
 * not from a regex on the word "official".
 */

import { MASTER_SOURCE_REGISTRY, sourceById } from "../sources/master-source-registry.js";

const TIER_ONE = "tier-1-primary-official";

export function registrySourceFor(record, registry = MASTER_SOURCE_REGISTRY) {
  if (record?.sourceId) return sourceById(record.sourceId, registry);
  if (record?.canonicalUrl) {
    return registry.find((item) => item.sourceUrl === record.canonicalUrl) || null;
  }
  return null;
}

export function isAuthoritativeSource(record, registry = MASTER_SOURCE_REGISTRY) {
  const source = registrySourceFor(record, registry);
  if (source?.official && source.sourceTier === TIER_ONE) return true;
  if (source?.verificationState === "primary-confirmed" && source.official) return true;
  if (record?.sourceTier === TIER_ONE && record.official === true) return true;
  if (record?.verificationStatus === "primary-confirmed") return true;
  return false;
}

export function confirmedWithinScope(record, claimed = {}) {
  const scope = record?.claimScope || {};
  for (const key of ["activity", "vesselClass", "direction", "chokepointId", "geography"]) {
    if (claimed[key] && scope[key] && String(scope[key]).toLowerCase() !== String(claimed[key]).toLowerCase()) {
      return false;
    }
  }
  return true;
}

export function isStale(record, now, maxAgeMs) {
  if (!Number.isFinite(maxAgeMs)) return false;
  const stamp = new Date(record?.observedAt || record?.reportedAt || record?.retrievedAt || 0).getTime();
  return !Number.isFinite(stamp) || now - stamp > maxAgeMs;
}
