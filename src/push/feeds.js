// The small feeds the alert service reads, one at a time, as the same rows the first screen lists.
import { newsFile } from '../api/feeds-response.js';
import { briefEvent } from '../api/events-brief.js';
import { fetchEonetEvents } from '../data/providers/eonet.js';
import { fetchGdacsEvents } from '../data/providers/gdacs.js';
import { normalizeUsgsFeature } from '../data/providers/usgs.js';
import { mergeDuplicateEvents } from '../events/event-deduplication.js';
import { severityBand } from '../events/severity.js';
import { storyEvent } from '../feeds/live-feeds.js';
import { worldReports } from '../ui/near-model.js';

const QUAKES = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const MAX_BYTES = 3_000_000;
const HOURS = 72;

function reader(fetchImpl) {
  return async (url, name) => {
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) { await response.body?.cancel(); throw new Error(`${name} did not answer`); }
    return response.json();
  };
}

// The full feed turns scores into words on its way out. These events skip that step.
const brief = (event) => briefEvent({ ...event, severity: severityBand(event.severity) });

const READ = {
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
  async news({ fetchImpl, now }) {
    const { value } = await newsFile.get({ fetchImpl, now });
    if (!value) throw new Error('no news file');
    return value.stories.filter((story) => now - Date.parse(story.last) < HOURS * 3600000).map(storyEvent);
  },
};

// One feed per run: a free Worker has 10 ms of processor time, and most of it goes on reading a feed.
const TURNS = ['quakes', 'news', 'quakes', 'hazards'];
export const RUN_EVERY_MS = 5 * 60000;
export const feedFor = (scheduledTime) => TURNS[Math.floor(scheduledTime / RUN_EVERY_MS) % TURNS.length];

export async function readFeed(feed, { fetchImpl = fetch, now = Date.now() } = {}) {
  const events = await READ[feed]({ fetchJson: reader(fetchImpl), fetchImpl, now });
  return worldReports({ events }, { now });
}
