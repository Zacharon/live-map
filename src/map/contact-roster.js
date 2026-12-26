import {contactCharts} from '../ui/terminal-controls.js';
import { speedLabel, speedScale } from '../moving-objects/contact-history.js';
import { distanceKm } from '../events/event-deduplication.js';
import { inViewport } from './attention-policy.js';
import { escapeHtml, safeSourceUrl } from '../events/event-normalizer.js';

// Contacts UX inspired by gods-eye-view; this Leaflet implementation operates
// only on the already fetched, bounded observation set. It never expands fetches.
export function nearbyContacts(objects, center, bbox, limit = 30) {
  return objects.filter(object => inViewport(object.latitude, object.longitude, bbox))
    .map(object => ({ ...object, distanceKm: distanceKm(center, object) }))
    .filter(object => Number.isFinite(object.distanceKm) && object.distanceKm <= 250)
    .sort((a,b) => a.distanceKm-b.distanceKm || String(a.id).localeCompare(String(b.id)))
    .slice(0, limit);
}

export function renderContactRoster(objects, selectedId, returnAvailable) {
  return `<div class="contact-heading"><strong>Nearby contacts</strong><span>Within 250 km · available observations</span></div>
    ${returnAvailable ? '<button type="button" data-contact-return>Return to previous view</button>' : ''}
    ${objects.length ? objects.map(object => `<button type="button" class="contact-row" data-contact-id="${escapeHtml(object.id)}" aria-pressed="${object.id===selectedId}"><span>${object.objectType==='aircraft'?'✈':'▴'} ${escapeHtml(object.displayName)}</span><small>${Math.round(object.distanceKm)} km · ${object.stale?'Delayed':'Observed'}</small></button>`).join('') : '<p class="contact-empty">No available contacts nearby. Enable aircraft or vessels and zoom to local scale.</p>'}`;
}

// The camera can move between pointer down and click. Keep each contact's actual
// button, including when the distance changes, so clicks and focus survive.
export function updateContactRoster(root, objects, selectedId, returnAvailable) {
  const markup = renderContactRoster(objects, selectedId, returnAvailable);
  if (root.dataset.renderedMarkup === markup) return;
  const template = document.createElement('template');
  template.innerHTML = markup;
  const rows = new Map([...root.querySelectorAll('[data-contact-id]')].map(row => [row.dataset.contactId, row]));
  let next = root.firstElementChild;
  // Moving nodes into root mutates the template's live HTMLCollection.
  const children = Array.from(template.content.children);
  for (const fresh of children) {
    const row = rows.get(fresh.dataset.contactId);
    let node = fresh;
    if (row) {
      row.setAttribute('aria-pressed', fresh.getAttribute('aria-pressed'));
      for (const tag of ['span','small']) {
        const label = row.querySelector(tag);
        const text = fresh.querySelector(tag).textContent;
        if (label.textContent !== text) label.textContent = text;
      }
      node = row;
    } else if (next?.outerHTML === fresh.outerHTML) node = next;
    if (node !== next) root.insertBefore(node, next);
    next = node.nextElementSibling;
  }
  while (next) {
    const stale = next;
    next = next.nextElementSibling;
    stale.remove();
  }
  root.dataset.renderedMarkup = markup;
}

// Change `root` into `next` and keep every element that is still there. An element counts as
// the same when its tag and class match, in order.
function patchChildren(root, next) {
  const kind = node => node.nodeName + ' ' + node.getAttribute?.('class');
  let old = root.firstChild;
  // Inserting a node takes it out of `next`, so walk a copy of both live lists.
  for (const fresh of Array.from(next.childNodes)) {
    const isElement = fresh.nodeType === 1;
    let match = old;
    while (match && kind(match) !== kind(fresh)) match = isElement ? match.nextSibling : null;
    if (!match) { root.insertBefore(fresh, old); continue; }
    while (old !== match) { const gone = old; old = old.nextSibling; gone.remove(); }
    old = match.nextSibling;
    if (match.isEqualNode(fresh)) continue;
    if (!isElement) { match.nodeValue = fresh.nodeValue; continue; }
    for (const {name} of Array.from(match.attributes)) if (!fresh.hasAttribute(name)) match.removeAttribute(name);
    for (const {name, value} of fresh.attributes) if (match.getAttribute(name) !== value) match.setAttribute(name, value);
    patchChildren(match, fresh);
  }
  while (old) { const gone = old; old = old.nextSibling; gone.remove(); }
}

// A playing replay redraws this panel every second or faster. A button that is replaced between
// press and release loses the click, so the buttons stay.
export function updateContactDetail(root, markup) {
  if (root.dataset.markup === markup) return;
  const template = document.createElement('template');
  template.innerHTML = markup;
  patchChildren(root, template.content);
  root.dataset.markup = markup;
}

export function renderContactDetail(object, history = object, cursor = null, playing = false) {
  if (!object) return '';
  const sourceUrl = safeSourceUrl(object.sourceUrl);
  const scale = speedScale(object);
  const knots = value => value === null ? 'Unknown' : value.toFixed(1);
  // Shown for the whole replay, also before the first reported speed: the buttons below must not move.
  const key = history.observedTrack?.length > 1 && speedScale(history).min !== null ?
    '<div class="track-scale">2D track · reported speed (kn)<div style="background:'+
      (scale.min === null ? '#adb9c5' : scale.min === scale.max ? scale.colors[0] : 'linear-gradient(to right,'+scale.colors.join(',')+')')+
      '"></div><span>'+knots(scale.min)+'</span><span>'+knots(scale.max)+'</span><small>Gray · unknown</small></div>' : '';
  const timestamp = new Date(object.observedAt);
  // Server public view flattens this metadata; local/demo normalizers can nest it.
  const provenance=object.providerMetadata?.public || object.providerMetadata || {};
  const license=safeSourceUrl(provenance.licenseUrl);
  return `<div class="contact-heading"><strong>${escapeHtml(object.displayName)}</strong><button type="button" data-contact-close aria-label="Close contact">×</button></div>
    <p>${escapeHtml(object.objectType)} · ${object.replay?'Replay':object.gap?'Last known position':object.stale?'Delayed position':'Observed position'}</p>
    ${object.gap ? '<p class="gap-note">'+escapeHtml(object.gap)+'. Cause unknown.</p>' : ''}
    <dl><dt>Position observed</dt><dd>${Number.isFinite(timestamp.getTime())?escapeHtml(timestamp.toISOString()):'Not supplied'}</dd><dt>Last contact</dt><dd>${Number.isFinite(object.lastContactAt)?escapeHtml(new Date(object.lastContactAt).toISOString()):'Not supplied'}</dd>
      <dt>Coordinates</dt><dd>${Number.isFinite(object.latitude)&&Number.isFinite(object.longitude)?object.latitude.toFixed(4)+', '+object.longitude.toFixed(4):'Unknown'}</dd>
      <dt>Speed</dt><dd>${speedLabel(object)}${object.speed===0?' · Zero speed reported':''}</dd>
      <dt>Altitude</dt><dd>${Number.isFinite(object.altitude)?Math.round(object.altitude)+' m':'Unknown'}</dd>
      <dt>Heading</dt><dd>${Number.isFinite(object.heading)?Math.round(object.heading)+'°':'Not supplied'}</dd><dt>Observed track</dt><dd>${object.observedTrack?.length || 1} samples · no predicted movement</dd></dl>
    ${key}${contactCharts(history)}
    ${history.observedTrack?.length>1 ? '<div class="track-controls"><button data-step="-1" aria-label="Previous sample">←</button><button data-track-play>'+(playing?'Pause':'Play')+'</button><button data-step="1" aria-label="Next sample">→</button><button data-track-end>Latest</button></div><div class="track-list">'+history.observedTrack.map((point,i)=>'<button data-sample="'+i+'" aria-pressed="'+(i===(cursor??history.observedTrack.length-1))+'"><time>'+new Date(point.observedAt).toISOString().slice(11,19)+' UTC</time> '+speedLabel({...history,...point})+'</button>').reverse().join('')+'</div>' : ''}
    <p>${sourceUrl?`<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(object.sourceName || 'Source')}</a>`:escapeHtml(object.sourceName || 'Source not supplied')}</p>
    ${license ? `<p><a href="${escapeHtml(license)}" target="_blank" rel="noopener noreferrer">${escapeHtml(provenance.licenseId || "Data license")}</a> · ${escapeHtml(provenance.attribution || object.sourceName || "")}</p>` : ""}
    ${provenance.coverage ? `<p>${escapeHtml(provenance.coverage)}</p>` : ""}
    ${provenance.changes ? `<p>${escapeHtml(provenance.changes)}</p>` : ""}
    ${provenance.timestampBasis ? `<p>${escapeHtml(provenance.timestampBasis)}</p>` : ""}`;
}
