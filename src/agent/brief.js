// Source-linked text built from command results. Every line about an event carries its report id
// and source link; anything without one says so. Severity, confidence and freshness stay separate,
// and no line says why something happened.
import { cleanText } from './untrusted.js';

export const NO_CAUSE = 'These are reports, not explanations: Live Map does not say what caused them.';

export function age(hours) {
  if (hours === null || hours === undefined) return 'time not given';
  if (hours < 1) return 'under 1 h ago';
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function citation(report) {
  const id = cleanText(report.id, 120) || 'no id';
  return report.sourceUrl ? `[${id}](${report.sourceUrl})` : `${id} (no source link loaded)`;
}

// One report, one line. The title is quoted because it is the publisher's text, not ours.
export function reportLine(report) {
  const confidence = report.confidence === null || report.confidence === undefined ? 'confidence not given' : `confidence ${report.confidence}`;
  const where = [report.place, report.country].filter(Boolean).join(', ') || 'place not given';
  const verification = report.verification ? `, ${report.verification}` : '';
  const starts = report.startsInHours ? `; starts in ${report.startsInHours < 1 ? 'under 1' : Math.round(report.startsInHours)} h` : '';
  return `- "${cleanText(report.title, 160)}" (${where}). Severity ${report.severity}; ${confidence}; updated ${age(report.ageHours)}${starts}${verification}. Source: ${report.source || 'not named'} ${citation(report)}`;
}

export function severityCounts(bySeverity = {}) {
  const parts = ['critical', 'high', 'medium', 'low', 'unknown'].filter(key => bySeverity[key]).map(key => `${bySeverity[key]} ${key}`);
  return parts.length ? parts.join(', ') : 'none';
}

export function summaryText(summary, heading = 'Loaded reports') {
  if (!summary) return '';
  const lines = [`**${heading}:** ${summary.count} matching. ${summary.scope}`];
  if (!summary.count) return lines.join('\n');
  lines.push(`Severity: ${severityCounts(summary.bySeverity)}.`);
  const fresh = summary.freshness || {};
  if (fresh.newestHours !== undefined) lines.push(`Freshness: newest ${age(fresh.newestHours)}, oldest ${age(fresh.oldestHours)}${fresh.unknownTime ? `, ${fresh.unknownTime} without a time` : ''}.`);
  const domains = Object.entries(summary.byDomain || {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => `${name} ${count}`);
  if (domains.length) lines.push(`Domains: ${domains.join(', ')}.`);
  if (summary.top?.length) lines.push('Top reports, highest severity first:', ...summary.top.map(reportLine));
  if (summary.sources?.length) lines.push(`Sources: ${summary.sources.slice(0, 8).map(item => (item.url ? `[${cleanText(item.name, 60)}](${item.url})` : `${cleanText(item.name, 60)} (no link)`)).join(', ')}.`);
  return lines.join('\n');
}

// What a sceptic would point at in the same results.
export function weaknessText(summary, reports = []) {
  if (!summary || !summary.count) return '**Sceptic:** nothing to test. No matching reports are loaded, which is not evidence that nothing happened.';
  const q = summary.quality || {};
  const lines = ['**Sceptic:** weaknesses in these reports:'];
  if (q.unverified) lines.push(`- Not marked verified: ${q.unverified} of ${summary.count}.`);
  if (q.withoutConfidence) lines.push(`- Without a confidence value: ${q.withoutConfidence}.`);
  if (q.withoutCoordinates) lines.push(`- Without coordinates, so a map view misses them: ${q.withoutCoordinates}.`);
  if ((summary.sources || []).length === 1) lines.push(`- Every report comes from one source (${cleanText(summary.sources[0].name, 60)}). Nothing here is independently corroborated.`);
  const stale = reports.filter(report => report.ageHours !== null && report.ageHours > 72);
  if (q.olderThan3Days) lines.push(`- Older than 3 days: ${q.olderThan3Days}${stale.length ? ` (such as ${stale.slice(0, 3).map(citation).join(', ')})` : ''}.`);
  if (lines.length === 1) lines.push('- No obvious gaps in the fields Live Map holds. That does not verify the events.');
  lines.push('- Severity is the publisher\'s or a derived band. It does not measure confidence or impact.');
  return lines.join('\n');
}

export function sourcesText(status) {
  if (!status) return '';
  if (!status.total) return `**Sources:** ${status.note}`;
  const bad = status.sources.filter(item => !['ok', 'healthy', 'live'].includes(item.status));
  const lines = [`**Sources:** ${status.total} reported in the last refresh${status.refreshed ? ` (${status.refreshed})` : ''}; ${status.total - bad.length} working.`];
  if (bad.length) lines.push(`Not working or switched off: ${bad.slice(0, 12).map(item => `${item.id} (${item.status})`).join(', ')}.`);
  return lines.join('\n');
}

export function viewText(view) {
  if (!view) return '';
  const where = view.center ? `centre ${view.center.lat}, ${view.center.lon}, zoom ${view.zoom ?? 'unknown'}` : 'map position unknown';
  return `**On screen:** ${where}${view.mapMode ? `, ${view.mapMode} view` : ''}. ${view.loadedReports} reports loaded${view.reportsInView === null ? '' : `, ${view.reportsInView} in view`}${view.timeWindowHours ? `, time window ${view.timeWindowHours} h` : ''}${view.selectedReport ? `, report ${view.selectedReport} selected` : ''}.`;
}
