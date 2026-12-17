# Source Explorer

Source Explorer is available at `/sources` and `source-explorer.html`.

It lets users inspect the governed source directory without implying that every source is live. Filters are preserved in the URL.

The app loads `/api/sources` first and falls back to the local registry module if the endpoint is unavailable. The status row shows the registry version, generated timestamp, request ID, and fallback state.

Supported deep links:

- `/sources?source=adsb-exchange`
- `/sources?domain=aviation`
- `/sources?access=open-api`
- `/sources?status=planned`
- `/sources?key=byok`
- `/sources?key=none&price=free`

Invalid source IDs fail safely and produce a warning instead of injecting query text into the page.

## Filters

- search
- domain
- access classification
- key requirement (`key` accepts `none`, `byok`, `account`, `licensed`, `link` or `unknown`)
- price (`price` accepts `free`, `paid` or `unknown`)
- implementation status
- source quality tier
- official-only
- implemented-only

Quick picks set the key and price filters together. Their counts describe the whole directory. Results also reflect the other filters. The browser applies key and price filters locally. A public API can require no key and still have an unknown price.

## Detail Panel

See the [setup guide](PROVIDER_SETUP.md) for server configuration. The panel shows variable names only. A built adapter can still be disabled. Check Diagnostics to see whether the deployment has received data.

Each source shows attribution, docs, terms, credentials, commercial-use status, redistribution status, caching, retention, refresh guidance, rate-limit guidance, review dates, limitations, and implementation status.

## Main App Integration

The main Live Map header links to `/sources` and preserves dashboard, sort, group, and card-density query state where practical. The main source-domain panel links each domain to `/sources?domain=...`.
# Open News and Social Sources

Source Explorer now records configuration-required open news/social providers and registry-only restricted platforms. A source must not be labeled live unless its adapter, attribution, terms, cache, and retention requirements are documented.
