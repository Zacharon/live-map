// Sample reports for the Local desk tests, at one fixed time.
export const NOW = Date.parse('2026-12-12T23:00:00Z');
export const UTC = { now: NOW, timeZone: 'UTC' };

export function alert(id, overrides = {}) {
  const { details = {}, ...rest } = overrides;
  return {
    id: `nws-alerts:${id}`, provider: 'nws-alerts', domain: 'weather', domainLabel: 'Weather',
    title: `Flood Watch issued for ${id}`, subtype: 'Flood Watch', place: 'Seattle and Vicinity',
    sourceName: 'NWS Seattle WA', sourceUrl: `https://api.weather.gov/alerts/urn:oid:${id}`,
    status: 'active', severityScore: 80, updatedAt: Date.parse('2026-12-12T22:00:00Z'), lat: 47.6, lon: -122.3, tags: ['NWS'],
    metadata: { coordinateMethod: 'representative alert geometry centroid', details: { Severity: 'Severe', Urgency: 'Expected', Certainty: 'Likely', Expires: '2026-12-13T18:00:00Z', ...details } },
    ...rest,
  };
}

export const quake = { id: 'usgs:1', provider: 'usgs', domain: 'hazards', domainLabel: 'Natural hazards', title: 'M2.1 near Seattle', lat: 47.5, lon: -122.2, place: '4 km N of Seattle, WA', sourceName: 'USGS', sourceUrl: 'https://earthquake.usgs.gov/x', severityScore: 20, updatedAt: Date.parse('2026-12-12T18:00:00Z') };
