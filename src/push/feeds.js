// The feeds the alert service reads, one at a time, as the same rows the first screen lists.
import { readCapped, releaseText, releaseUrl } from '../api/published-file.js';
import { briefEvent } from '../api/events-brief.js';
import { fetchEonetEvents } from '../data/providers/eonet.js';
import { fetchGdacsEvents } from '../data/providers/gdacs.js';
import { normalizeUsgsFeature } from '../data/providers/usgs.js';
import { mergeDuplicateEvents } from '../events/event-deduplication.js';
import { severityBand } from '../events/severity.js';
import { NEWS_MAX_BYTES, readNews, storyEvent } from '../feeds/live-feeds.js';
import { WIDELY, weightOf } from '../searches/search.js';
import { worldReports } from '../ui/near-model.js';

const QUAKES = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const MAX_BYTES = 3_000_000;
const HOURS = 72;

function reader(fetchImpl) {
  return async (url, name) => {
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`${name} did not answer`); }
    return JSON.parse(await readCapped(response, MAX_BYTES));
  };
}

// The full feed turns scores into words on its way out. These events skip that step.
const brief = (event) => briefEvent({ ...event, severity: severityBand(event.severity) });

const LISTS = {
  async quakes({ fetchJson, now }) {
    const data = await fetchJson(QUAKES, 'USGS');
    if (!Array.isArray(data?.features)) throw new Error('USGS sent something else');
    return data.features.map((feature) => normalizeUsgsFeature(feature, new Date(now)).event).filter(Boolean).map(brief);
  },
  // Both agencies list the same cyclones, so they are read together and each counts once, as on the page.
  async hazards({ fetchJson, now }) {
    const context = { fetchJson, now, hours: HOURS };
    const [gdacs, eonet] = await Promise.all([fetchGdacsEvents(context), fetchEonetEvents(context)]);
    return mergeDuplicateEvents([...eonet.events, ...gdacs.events]).map(brief);
  },
};

// The news file holds up to 4,000 stories and changes every two hours. Cleaning all of them takes many
// times longer than a run may last, so only the ones asked for are, and an unchanged file is left after its first lines.
async function readStories({ fetchImpl, now, builtAt }) {
  let built = null;
  const known = (text) => { built ??= text.match(/"builtAt"\s*:\s*"([^"]{10,40})"/)?.[1] ?? null; return built !== null && built === builtAt; };
  const text = await releaseText(releaseUrl('live-feeds/news.json'), NEWS_MAX_BYTES, fetchImpl, known);
  if (text === null) throw new Error('no news file');
  if (built !== null && built === builtAt) return { builtAt, entries: [], rows: () => [] };
  const raw = JSON.parse(text);
  if (!readNews({ ...raw, stories: [] })) throw new Error('not a news file');
  return {
    builtAt: built,
    entries: (Array.isArray(raw.stories) ? raw.stories : [])
      .filter((story) => typeof story?.id === 'string' && Array.isArray(story.outlets) && now - Date.parse(story.last) < HOURS * 3600000)
      .map((story) => ({ id: story.id, weight: story.outlets.length >= WIDELY ? 3 : 0, story })),
    rows: (taken) => worldReports({ events: readNews({ ...raw, stories: taken.map((one) => one.story) }).stories.map(storyEvent) }, { now }),
  };
}

// One feed at a time, in turns of five minutes.
const TURNS = ['quakes', 'news', 'quakes', 'hazards'];
export const TURN_MS = 5 * 60000;
export const turnOf = (scheduledTime) => Math.floor(scheduledTime / TURN_MS);
export const feedFor = (scheduledTime) => TURNS[turnOf(scheduledTime) % TURNS.length];

/**
 * What a feed holds now: `entries` lists every report as { id, weight }, and `rows(some)` gives those in
 * full. `builtAt` names this edition of the news file. Pass it back to skip the file while it is the same.
 */
export async function readFeed(feed, { fetchImpl = fetch, now = Date.now(), builtAt = null } = {}) {
  if (feed === 'news') return readStories({ fetchImpl, now, builtAt });
  const rows = worldReports({ events: await LISTS[feed]({ fetchJson: reader(fetchImpl), now }) }, { now });
  return { builtAt: null, entries: rows.map((row) => ({ id: row.id, weight: weightOf(row), row })), rows: (taken) => taken.map((one) => one.row) };
}
