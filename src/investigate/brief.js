// Country or area brief: counts and links from what is loaded, each with the coverage it rests on.
// No scores, no ranks, no index. Absence of loaded data is said as such, never as zero risk.
import { CONFLICT_RELEASES, CONFLICT_WINDOW } from '../overlays/packs/conflict.js';
import { deathTotals, facetCounts } from './analysis.js';
import { HAZARD_DOMAINS, inBbox, isGenericName } from './items.js';

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/** Country names present in the loaded items, for the picker. */
export function knownCountries(items) {
  const names = new Map();
  for (const item of items) if (item.country) names.set(item.country.toLowerCase(), item.country);
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * scope: { country } or { bbox, label }. items: every loaded item (reports, contacts, features, conflict).
 * context: { hours, conflictLoaded, activeLayers: [{ id, name }] } for the coverage lines.
 */
export function buildBrief(items, scope, context = {}) {
  const match = scope?.country
    ? (item) => same(item.country, scope.country)
    : (item) => inBbox(item, scope?.bbox);
  const inScope = items.filter(match);
  const reports = inScope.filter((item) => item.kind === 'report');
  const hazards = reports.filter((item) => HAZARD_DOMAINS.includes(item.domain));
  const conflict = inScope.filter((item) => item.kind === 'conflict');
  const features = inScope.filter((item) => item.kind === 'feature');
  const deaths = deathTotals(conflict);
  const byLayer = facetCounts(features, 'source', 8);
  const label = scope?.country || scope?.label || 'This area';
  const coverage = [
    `Reports: only what this page loaded for the last ${context.hours ?? '?'} hours. Feeds cover some places far better than others.`,
    context.conflictLoaded
      ? `Conflict: UCDP Candidate releases ${CONFLICT_RELEASES.join(' and ')}, events dated ${CONFLICT_WINDOW.from} to ${CONFLICT_WINDOW.to}. Provisional and historical, not live.`
      : 'Conflict: the UCDP dataset is not loaded yet. Press "Load conflict data" to include it.',
    context.activeLayers?.length
      ? `Facilities and places: only the ${context.activeLayers.length} map layer(s) that are on and loaded for the current view (${context.activeLayers.map((l) => l.name).slice(0, 4).join(', ')}${context.activeLayers.length > 4 ? ', …' : ''}).`
      : 'Facilities and places: no map layer is on, so none are counted.',
    scope?.country
      ? 'Matched by the country name each source gives. Items with no country are left out, so counts can be low.'
      : 'Matched by position inside the area. Approximate places count where they are marked.',
  ];
  return {
    label,
    coverage,
    reports: { count: reports.length, byType: facetCounts(reports, 'type', 8), bySeverity: facetCounts(reports, 'severity', 6), bySource: facetCounts(reports, 'source', 6) },
    hazards: { count: hazards.length, byType: facetCounts(hazards, 'type', 6) },
    conflict: {
      count: conflict.length,
      byType: facetCounts(conflict, 'type', 3),
      approximate: conflict.filter((item) => item.precision?.approximate).length,
      flagged: conflict.filter((item) => item.flag).length,
      deaths,
      parties: facetCounts(conflict.flatMap((item) => item.entities.filter((entity) => !isGenericName(entity.name)).map((entity) => ({ ...item, type: entity.name }))), 'type', 8),
    },
    facilities: { count: features.length, byLayer },
    // Contacts carry no country, so they are counted only for an area.
    contacts: scope?.country ? null : inScope.filter((item) => item.kind === 'contact').length,
  };
}

/** A short plain-text version, for the agent and for copying. */
export function briefText(brief) {
  const lines = [`${brief.label}`];
  lines.push(`Reports loaded: ${brief.reports.count}${brief.reports.count ? ` (${brief.reports.byType.slice(0, 4).map((r) => `${r.value} ${r.count}`).join(', ')})` : ''}.`);
  lines.push(`Hazard reports: ${brief.hazards.count}.`);
  if (brief.conflict.count) {
    const d = brief.conflict.deaths;
    lines.push(`UCDP conflict events: ${brief.conflict.count} (${brief.conflict.byType.map((r) => `${r.value} ${r.count}`).join(', ')}); deaths as published, best ${d.best} (low ${d.low}, high ${d.high})${d.missing ? `, ${d.missing} without an estimate` : ''}; ${brief.conflict.approximate} with an approximate place; ${brief.conflict.flagged} flagged for checking by UCDP.`);
  } else lines.push('UCDP conflict events: none in the loaded data for this scope.');
  lines.push(`Mapped facilities and places counted: ${brief.facilities.count}.`);
  lines.push('Coverage:', ...brief.coverage.map((line) => `- ${line}`));
  return lines.join('\n');
}
