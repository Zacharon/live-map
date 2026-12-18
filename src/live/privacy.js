// What the live desk refuses to carry. Dispatch calls are reports, not confirmed crimes, and some of
// them describe people at their worst moment. These rules run in every adapter, on the server and in
// the page, so a source that adds a new column cannot widen what the desk shows.
import { stripMarkup } from '../data/providers/publication-policy.js';

// Call types that involve a person's health, family, sexual violence, children or self-harm.
// Matching is on the type text the source publishes. Unknown types are kept, so this list errs wide.
const SENSITIVE_TYPE = new RegExp([
  'medic', 'medical', '\\baid\\b', 'ems\\b', 'ambulance', 'cardiac', 'arrest\\b', 'breath', 'unconscious',
  'overdose', '\\bod\\b', 'injur', 'sick', 'seizure', 'stroke', 'diabet', 'pregnan', 'childbirth', 'bleed', 'choking',
  'psych', 'mental', 'edp\\b', 'emotionally disturbed', 'suicid', 'self[- ]harm', 'welfare', 'well[- ]being',
  'domestic', '\\bdv\\b', '\\d{3}dv\\b', 'family', 'abuse', 'neglect', 'child', 'juvenile', 'minor\\b', 'runaway', 'missing person',
  'sex', 'rape', 'molest', 'indecent', 'exposure', 'prostitut', 'stalk', 'harass', 'threat',
  'death', 'deceased', 'dead', 'body found', 'homicide', 'fatal', 'shooting', 'stabbing', 'hostage',
  'acuity', 'triage', 'nurse', 'person down', 'man down', '\\bfall\\b', 'fall victim', 'lift assist', 'crisis', 'cutting',
  '\\b1144\\b',
  // Added for the Orlando, Toronto and Calgary vocabularies: violence against a person, drug calls, medical
  // detail that police and fire lists use, and people on foot or bike in a crash.
  '\\bbattery\\b', 'assault', 'kidnap', 'abduct', '\\belder', 'vulnerable adult', 'baker act', 'marchman', 'drug', 'narcotic',
  '\\bcpr\\b', 'unresponsive', 'chest pain', 'allergic', 'drown', 'pedestrian', 'cyclist',
].join('|'), 'i');

// Status lines of a dispatch system that are about officers or units, not about an incident. They are
// not shown, but they are not sensitive either, so they are counted apart from the sensitive rows.
const NON_INCIDENT_TYPE = /\bavailable\b|patrol area|out of service|on break|in service\b|unit status|^test\b/i;
export function isNonIncidentType(text) {
  return NON_INCIDENT_TYPE.test(String(text || ''));
}

// CHP adds ambulance codes to a collision type, such as "1179-Trfc Collision-1141 Enrt". The collision is
// road information; whether an ambulance was called is about a person, so the codes are removed.
export function withoutAmbulanceCodes(type) {
  return String(type || '').replace(/[-\s]*\b1141\b(?:\s*Enrt)?/gi, '').trim();
}

export function isSensitiveType(text) {
  return SENSITIVE_TYPE.test(String(text || ''));
}

// Free text that can name people (descriptions, narratives, caller notes) is never copied.
// Types and block addresses pass through this to remove anything that looks like a name tag or phone.
export function cleanLabel(value, { maxLength = 80 } = {}) {
  const text = stripMarkup(String(value ?? ''))
    .replace(/[<>]/g, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\+?\d[\d\s().-]{8,}\d(?!\w)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, maxLength);
}

const TRAILING_UNIT = /(?:,\s*|\s+)(?:(?:apt\.?|apartment|unit|ste\.?|suite|bldg\.?|building|fl\.?|floor|rm\.?|room)\s*#?\s*[A-Za-z0-9-]+|#\s*[A-Za-z0-9-]+)\s*$/i;

// "5027 46th Ave S" becomes "5000 block 46th Ave S". "3900 BLK X" and "003XX Canal St" are already blocks.
export function blockAddress(value) {
  let text = cleanLabel(value, { maxLength: 100 });
  if (!text) return '';
  while (TRAILING_UNIT.test(text)) text = text.replace(TRAILING_UNIT, '').trim();
  if (!text) return '';
  text = text.replace(/\bBLK\b/i, 'block').replace(/\bblock\b/i, 'block');
  if (/^\d+\s+block$/i.test(text)) return ''; // a number and the word block alone say nothing
  const xx = text.match(/^0*(\d{1,3})XX\s+(?:Blk\s+)?(.+)$/i);
  if (xx) return `${Number(xx[1]) * 100} block ${xx[2].replace(/^block\s+/i, '')}`;
  const already = text.match(/^(\d+)\s+block\s+(.+)$/i);
  if (already) return `${already[1]} block ${already[2]}`;
  const number = text.match(/^(\d{1,6})[A-Za-z]?(?:-\d{1,6}[A-Za-z]?)?\s+(.+)$/);
  if (number) {
    const block = Math.floor(Number(number[1]) / 100) * 100;
    return `${block} block ${number[2]}`;
  }
  return text;
}

const CATEGORY_RULES = [
  ['fire', /fire|smoke|burn|explosion|alarm|hazmat|gas leak|odor|elevator|wires?\b|flood/i],
  ['traffic', /traffic|crash|collision|accident|vehicle|auto|car\b|veh\b|hit and run|road|lane|stall|disabled|debris|hazard|signal|tow|1183|1182|1179|1125|1144/i],
  ['police', /police|burglar|theft|robbery|larceny|suspicious|disturb|noise|trespass|vandal|fight|alarm|assist|check|patrol|property|panhandl|shots?|weapon|assault|911/i],
];

export function categoryFor(type, feedKind) {
  const text = String(type || '');
  if (feedKind === 'traffic') return 'traffic';
  for (const [name, pattern] of CATEGORY_RULES) if (pattern.test(text)) return name;
  return feedKind === 'fire' ? 'fire' : 'other';
}
