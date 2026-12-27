# Security Invariants

These rules capture the current security baseline, including PR #36.

## API Abuse Controls

- Every public `/api/*` path must have Free-compatible abuse protection.
- Cloudflare Worker API routes use `src/api/rate-limit.js` in `src/worker.js`.
- Netlify compatibility functions must use `withPublicApiGuard()` from `netlify/functions/lib/response.mjs`.
- `/api/changes` follows the same Worker, Pages, and Netlify public API guards and bounded query contract.
- Rate-limit failures return JSON `429` with `Retry-After`.
- Oversized request bodies return JSON `413`.
- Unknown `/api/*` addresses return JSON `404`, not frontend HTML: the Worker by itself, Netlify by the last `/api/` rule in `netlify.toml`.

## JSON Body Handling

- Do not use naked `request.json()` on public routes.
- JSON POST routes must parse through bounded helpers.
- Malformed JSON returns JSON `400`.
- Empty valid bodies may be treated as `{}` only when route behavior explicitly allows it.
- Parsing must fail closed when body size cannot be bounded.

## Alerts while the page is closed

- `/api/mcp` only reads. A tool never writes, never takes an address to fetch, and never returns raw upstream errors. A request with an `Origin` other than the site's own is refused. Arguments are checked against the published schema and unknown ones are refused.
- `/api/push` sends requests to an address a visitor gives. Only the push services in `readSubscription` (`src/push/web-push.js`) are accepted, by exact host, over HTTPS, without port or credentials, and redirects are not followed.
- A subscription is stored only after its push service accepted a test message, so invented addresses do not fill the table. The total is capped in the same statement that stores one, and one internet address can take ten new places a day.
- Only `cf-connecting-ip` says who asks, because Cloudflare sets it. It is stored only as a hash with a random value, and both are deleted when the day is over.
- Only `live-map.zacharyfavaron.workers.dev` serves `/api/push` (`src/push/site.js`). Preview builds share its database and must never reach it.
- Push addresses, their keys and the sender's private key stay in the database. They are never returned, logged or put in an error.
- Places are rounded to 0.1 degree and lose their name before they are stored.
- Text from feeds in an `/api/mcp` answer has no control or invisible characters and is marked as data.
- `sw.js` has no `fetch` handler and no cache, and opens only pages of this site.

## Secrets

- No real API keys, tokens, OAuth secrets, auth emails used as credentials, or private keys in source, docs, tests, fixtures, screenshots, or frontend bundles.
- The browser-secret validator exempts only the exact public Cesium 1.145 default ion token embedded in `vendor/cesium/index.js` and `vendor/cesium/Cesium.js`, using its SHA-256 digest. This does not permit application credentials or replacement tokens.
- The browser-secret validator and the syntax check skip these folders at the repository root only: `artifacts`, `qa-artifacts`, `.wrangler`, `.gstack`, `.claude` (agent worktrees, which are whole extra checkouts) and `.playwright-mcp`. The same names deeper in the tree are scanned. `tests/secret-scan-tests.mjs` plants tokens to prove both.
- `.env`, `.env.*`, secret files, `secrets/`, `.wrangler/`, and `.dev.vars` stay ignored.
- `.env.example` may contain variable names only with empty values.
- Cloudflare/GitHub/provider secret names may be documented by name only.

## Frontend Exposure

- Local foundation normalizes event source/provider URLs to HTTP(S) without embedded user/password credentials. Moving-object coordinates reject missing/null values, and OpenSky position time must be present independently of last-contact time.

- Browser JS/HTML must not include provider credentials or private auth emails.
- Feed text is handled in three separate steps. `decodeEntities` in `src/data/providers/rss-feed.js` decodes each XML entity once, in one pass. `stripMarkup` in `src/data/providers/publication-policy.js` reads the fragment once and returns plain text: tags and comments become a space, `script` and `style` go with their content, anything left open is dropped to the end, and the result never contains `<` followed by a character that could open markup. The page still escapes that text with `escapeHtml` when it renders it. Do not go back to matching tags with patterns. See `tests/markup-escaping-tests.mjs`.
- Provider-controlled external links must pass the shared absolute HTTP(S), no-credentials boundary at ingestion and rendering; rejected or missing destinations render unavailable text. Escape HTML and attributes after validation. See `src/sources/source-url.js` and `tests/audit-repair-tests.mjs`.
- Netlify assets have CSP/security headers in `netlify.toml`. Backlog item: add equivalent headers around Cloudflare `env.ASSETS.fetch()` responses.

## Provider Fetch Safety

- Provider URLs should be fixed, registry-controlled, or explicitly allowlisted.
- USGS ingestion uses a fixed HTTPS feed URL with redirects rejected, timeout and byte cap. Imported USGS event links are restricted to `https://earthquake.usgs.gov/`.
- Stored ingestion errors and `/api/changes` database failures return sanitized public status; database connection details remain server-side.
- Server-side fetch helpers need timeouts, bounded retries, cache/backoff, and sanitized errors. Events orchestration aborts in-flight provider fetches at 8 seconds and keeps the failure visible in `sourceStatus`.
- Provider errors must not expose stack traces, raw payloads, tokens, keys, or private contact emails.
- RSS redirects must remain on the validated configured feed origin (same scheme,
  hostname and effective port). Missing destinations, credentials and IPv6 literal
  feed hosts are refused before another fetch. No feed currently requires an IPv6
  literal; such support needs a separately reviewed address policy.
- The portable RSS guard does not resolve DNS or pin addresses. The configured
  feed's DNS and deployed egress restrictions remain trust assumptions, not
  verified public-address guarantees. Cross-origin provider moves fail closed and
  require review of the registry URL; do not auto-enroll redirect destinations.
- Every answer that `src/data/providers` gets is read through `readSourceText` (`src/data/providers/source-body.js`)
  or `fetchBoundedPublicJson`, up to a limit: 16 MiB as a rule, 32 MiB for NASA FIRMS,
  1 MiB for RSS (8 MiB for CISA advisories), 2 MiB for public tracking, 1 MiB for NHC. A source that
  sends more counts as failed and is not asked a second time in that request. The routes in
  `src/api` that pass on another service's answer have their own limits.
- The limit applies to streamed response bytes before decoding or retaining each chunk. Oversized declared lengths refuse before a
  read; absent/incorrect lengths still hit the streaming counter. Overflow cancels
  the reader, and the lock is released on success or failure. Streaming UTF-8
  decoding preserves split multibyte characters.

## Required Regression Tests For Security Changes

- `npm run check:syntax`
- `npm run test:platform`
- `npm run security:scan`
- `npm run security:repo-scan`
- Add or update focused tests in `tests/run-tests.mjs` for any changed route invariant.
