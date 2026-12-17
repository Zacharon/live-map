// Feature inspector markup. Every value is escaped; every link passes the shared http(s) check first.
import { escapeHtml } from '../events/event-normalizer.js';
import { safeSourceUrl } from '../sources/source-url.js';

function link(url, label) {
  const safe = safeSourceUrl(url);
  return safe
    ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`
    : `<span>${escapeHtml(label)}</span>`;
}

export function formatCoordinate(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

function row(label, value) {
  return value ? `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>` : '';
}

// pick: { definition, feature, lat, lon, approximate } — lat/lon are the feature's point, or where a
// line or area was clicked (marked approximate).
export function featureHtml({ definition, feature, lat, lon, approximate = false }) {
  const props = feature.props || {};
  const { source } = definition;
  const name = props.name || 'Unnamed feature';
  const date = props.observedAt
    ? escapeHtml(props.observedAt)
    : definition.asOf ? `${escapeHtml(definition.asOf)} <small>(layer date)</small>` : '';
  const coordinates = formatCoordinate(lat, lon);
  const sourceLine = props.sourceUrl
    ? link(props.sourceUrl, `Record at ${source.name}`)
    : source.url ? link(source.url, source.name) : escapeHtml(source.name);
  const license = source.license ? (source.licenseUrl ? link(source.licenseUrl, source.license) : escapeHtml(source.license)) : '';
  return `<h3 class="ovl-inspect-title">${escapeHtml(name)}</h3>`
    + `<p class="ovl-inspect-layer">${escapeHtml(definition.name)}${definition.sensitivity === 'sensitive' ? ' <span class="ovl-badge">Sensitive</span>' : ''}</p>`
    + '<dl class="ovl-facts">'
    + row('Type', escapeHtml(props.type || ''))
    + row('Operator', escapeHtml(props.operator || ''))
    + row('Country', escapeHtml(props.country || ''))
    + row('Status', escapeHtml(props.status || ''))
    + row('Data date', date)
    + row(approximate ? 'Clicked at' : 'Coordinates', coordinates ? `<span class="ovl-mono">${escapeHtml(coordinates)}</span>` : '')
    + row('Source', sourceLine)
    + row('Licence', license)
    + row('Source id', props.id ? `<span class="ovl-mono">${escapeHtml(props.id)}</span>` : '')
    + '</dl>'
    + (source.attribution ? `<p class="ovl-attrib">${escapeHtml(source.attribution)}</p>` : '');
}

// Several features under the pointer: list them and let the person choose one.
export function pickListHtml(picks, limit = 40) {
  const shown = picks.slice(0, limit);
  const more = picks.length - shown.length;
  return `<h3 class="ovl-inspect-title">${picks.length} features here</h3>`
    + '<ul class="ovl-picks">'
    + shown.map((pick, index) => `<li><button type="button" data-pick="${index}"><b>${escapeHtml(pick.feature.props.name || 'Unnamed feature')}</b>`
      + `<span>${escapeHtml(pick.definition.name)}${pick.feature.props.type ? ' · ' + escapeHtml(pick.feature.props.type) : ''}</span></button></li>`).join('')
    + '</ul>'
    + (more > 0 ? `<p class="ovl-note">${more} more here. Zoom in to separate them.</p>` : '');
}
