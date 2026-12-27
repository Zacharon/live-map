# Next task queue

Open work only. Take one item, keep it small, and delete it here in the pull request that finishes it. What was done goes to [LAST_30_DAYS.md](LAST_30_DAYS.md). Older entries are in the [archive](NEXT_TASK_QUEUE_ARCHIVE.md).

## For the owner

- Check the site on a real iPhone and Android phone: the first screen, the space at the bottom edge (no page has `viewport-fit=cover`), the report search with the keyboard open, and VoiceOver or TalkBack on the sheets.
- Decide which tools behind **All tools** still earn their place.
- Decide about the routes that no page calls: `/api/layers`, `/api/markets`, `/api/infrastructure`, `/api/source-status`, `/api/briefs` and `/api/alerts/test`, and about `about.html`. Keep each with a golden path, or remove it. `node scripts/golden.mjs unguarded` lists every file without one.
- Decide which sources that are switched off should be set up. [SOURCE_STATUS_2026-12-07.md](SOURCE_STATUS_2026-12-07.md) lists them; several are free and need no key.
- Review the Hormuz draft assessment (`node scripts/replay-hormuz-frozen-sample.mjs` builds it). An approval made by a test is not a review.

- Decide how large an area one request for aircraft and ships may cover (40 degrees now, `MAX_BBOX_SPAN_DEGREES` in `src/moving-objects/schema.js`).

## Next, small

- Give `/` and `/profile` a browser proof in `golden/paths.json`. Both can break today while the checks stay green. Needs the owner's label.
- Make `scripts/guard.mjs` see a second `.oxlintrc.json` and the ways to skip a test that it misses. Needs the owner's label.
- Let `.github/workflows/cloudflare-validation.yml` fail when the bundle fails. A failure whose text contains "login" passes today. Needs the owner's label.
- Limit how much of an answer `opensky.js`, `reliefweb.js` and the shared fetch in `orchestrator.js` read. They call `response.json()` without a limit.
- `src/ingestion/worker-handlers.js` retries a job when no database is set. Accept the message and log the reason instead.
- Say that aircraft and ships are not available where the host has no `/api/moving-objects`. The Cloudflare copy shows "Awaiting source" for ever.
- Answer unknown `/api/*` addresses on Netlify with JSON `404`. A visitor gets Netlify's own web page now.
- Use one guard for public requests: `guardPublicApiRequest` in `netlify/functions/lib/response.mjs` repeats `guardApiRequest` in `src/api/rate-limit.js`.
- Load `synthetic-chokepoint-scenario.js` only for the demo. `src/app-controller.js` loads it for every visitor.
- Weather warnings cover US places only. Another country needs a free official source with real warning areas.
- Draw story counts on the 3D globe too ([OPEN_INTEL_ROADMAP.md](OPEN_INTEL_ROADMAP.md)).

## Next, needs a plan first

- Make the answer of `/api/events` smaller. A day is about 11 MB (0.6 MB compressed), and the largest part is `providerResults`.
- Remove the invented "previous score" in `src/risk/country-risk.js`. Scores rise by up to 2 points.
- Do not alert about old reports when a visitor widens the time window (`src/alerts/place-watch.js`).
- Keep US warnings that are still in force when they began before the time window.
- Serve `/api/country-risk` and `/api/moving-objects` on Cloudflare, or on any other second host.
- Merge the four source registries into one, split `src/app-controller.js`, and use one route table for both hosts. Each only behind `npm run golden:affected`.
- Before USGS data is collected into a hosted database: run the native PostgreSQL concurrency and restore checks ([DURABLE_INGESTION_LOCAL.md](DURABLE_INGESTION_LOCAL.md)) and settle how long data is kept.

## Older ideas, not checked again

From the [archive](NEXT_TASK_QUEUE_ARCHIVE.md); see first whether they still hold.

- On phones, fold the watch controls so that more than two reports show before scrolling.
- Let the night, thermal and scanline modes tint the offline map too.
- Read official notices about straits and canals from their authorities.
- Decide how added Forge events and the change list fit together before stored mode uses them.
- Type checks through JSDoc (`checkJs`), and one runner for all source adapters.

## Only with the owner's explicit request

Switching on a new source, collecting data into a hosted database (Queue, Hyperdrive, `LIVE_MAP_INGEST_USGS`), a paid service, a deployment, or a move to another host.
