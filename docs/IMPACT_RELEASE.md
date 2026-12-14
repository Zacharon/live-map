# Live Map • public preview and release notes

## Open the map

Run `npm ci` with Node 22 or later, then `node scripts/preview-public-local.mjs 8796 --impact`. The [public-only view](http://127.0.0.1:8796/impact.html?public=1) works with no account. It hides the sandbox, never injects demo markers when a feed fails and labels coverage gaps. Five passage references are fixed geography. Satellite positions are estimates from orbital elements. Aircraft and vessels require a region. [Open history](http://127.0.0.1:8796/impact.html?public=1#history) for the public search. The [full globe](http://127.0.0.1:8796/impact.html) has separate simulations. The existing Watch workspace remains the hosted homepage.

## Watch and globe preview

The published globe at https://liveworldmap.netlify.app/impact is the reviewed public release. The Watch mobile and regional globe refinements below shipped on December 13, 2026. Open [Watch reports](http://127.0.0.1:8796/index.html?basemap=dark) for the original map or use the public-only view above for the globe.

- On a phone, **Reports** and report details use the space between the header and bottom navigation. **Sort & filter** reveals source, read tracking and organization controls. **Back to reports** restores the previous scroll position. The local preview defaults to bundled Natural Earth geography because its image policy only allows local tiles.
- In **Global Situation**, type a city, country, airport code, port or passage. Choose a place to move there without a tracking request. **Follow zoom** narrows the situation cards and table above 1.1× zoom. **On screen** always follows the map and **Worldwide** includes the rest of the loaded feed. Unlocated events remain searchable worldwide. Current markers and polygons use the same camera projection as the list. Density clusters can represent several records.
- **Sort & filter** sorts by distance from map center or newest first. Source filtering includes linked evidence. **Track changes** remembers loaded public incident signatures in this tab, across the whole current report set. Subsequent checks label new and revised reports. It excludes moving tracks, replay and private watches. In the published release, reloading clears the comparison. This is independent of Watch’s saved read baseline.
- **Watch map center** or **Watch this location** opens an editable radius for review. Without an open profile, this creates a temporary guest in memory. Choose **Save zone** and **View my impact**. Select a place in **My watched places** to return to its radius. Open an existing profile first to save there. Watch’s original browser records only enter the globe through the explicit review and import action. Nothing is silently migrated. Public location search uses an approximate local gazetteer. No city label establishes the location of a news story.
- **Tracking & orbits** accepts a named area or the map center. Only a manual choice updates the tracking area. Coverage varies by receiver. Finnish AIS does not provide global vessel positions. The five passage references remain geography. Commercial ADS-B hosting and additional CelesTrak groups remain gated. Consult [ADSB.lol terms and limits](https://www.adsb.lol/docs/open-data/free-adsb-api) and [SatNOGS DB attribution](https://db.satnogs.org/about/) before release.

## Local changes after publication

See [Investigating public reports](IMPACT_INSIGHTS.md) for the new Coverage, Briefing and Compare views, incident timelines and adaptive rendering. The local globe uses public report fingerprints across visits for up to 24 hours. The Watch homepage retains its own separate baseline.

Use **Layers → Incidents only** to hide routine aircraft, vessel and orbital positions and fixed passage references. The previous filters return when you turn it off. Incident reports such as airport ground stops and space weather remain eligible. Use search to find other loaded records. Turning off routine positions does not change upstream coverage.

In WebGL mode the globe draws the planet and marker batches directly on a smaller surface while moving. Text, hit testing and card filtering use the same camera in CSS pixels. After 115 ms without motion the renderer restores detail and retains the terrain for subsequent marker animation. Reduced motion and the 2D fallback skip the resolution change. Run `node tests/impact-motion.mjs` against the public-only preview to check zoom and restoration at 1920×1080. This uses current public data and scripted wheel input. The separate `node tests/impact-performance.mjs` stress test uses synthetic markers.

## Search and sources

Use either search box for a place, current event, company, source, tag, identifier or product. **What's Affecting Me** adds source types, a time window, **Browse** and **Multiple reports only**. The [source and card guide](IMPACT_SOURCES.md) lists the adapters, publisher links, timing, request budgets and card fields. The search index includes unlocated and older reports independently of globe visibility. Open a card to inspect dated evidence. A publisher mention alone cannot establish a personal loss or outage.

Choose **Filter event types** under Layers for individual categories. The six parent switches control map visibility. A hidden category stays searchable. Report counts can include events without geometry. **View sources** distinguishes reporting, limited, optional and on-demand coverage. A session retains recent source checks and captured globe states in memory.

## Profile choices

On either surface, choose **Use a temporary profile** to try matching in memory without login. Reload or clear the guest profile to forget it. A guest cannot use the credential or connector controls.

The repo preview has a local vault. **My profile** asks for a nickname and twice-entered passphrase on first use. A returning browser gets **Welcome back**. Use **Export backup** and **Restore from backup** to move to a fresh browser. The encrypted file includes saved provider keys. Store it and your passphrase separately. Restore never overwrites an existing profile. Updated profiles start a fresh revision history on restore. To copy existing watches open **Import places, calendar or profile**, choose **Review saved Watch places** and inspect the proposed additions. The original Watch storage stays unchanged. The localhost preview redirects page loads to 127.0.0.1 so the API and vault share one origin. A different origin has separate browser storage.

Hosted sign-in is optional. Public search, globe and source coverage work while signed out. A hosted site has no local password setup, provider key editor, connector inbox or backup transfer. Only the hosted profile fields are saved after the person chooses sign-in and submits additions. The account API sees those fields and encrypts them before storage. The operator controls the encryption key. This is not end-to-end encryption. Personal data is excluded from public feeds.

## Optional managed OAuth on Netlify

The unconfigured default is guest access. No identity provider, database, account or secret was provisioned by this change. The following are deployment dependencies for account saving only.

1. Use a dedicated Supabase project. Disable email/password, anonymous and unused methods. Review and apply [the account schema](../db/impact-profile.sql) once. It grants the authenticated role owner-only access under row-level security. Do not use a service-role key.
2. Enable the desired providers in Supabase Auth. Register the Supabase callback for each provider. See [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [GitHub](https://supabase.com/docs/guides/auth/social-sign-in/auth-github) and [LinkedIn](https://supabase.com/docs/guides/auth/social-sign-in/auth-linkedin). For ChatGPT use an approved [identity-only client](https://developers.openai.com/siwc/quickstart) and a [custom OIDC provider](https://supabase.com/docs/guides/auth/custom-oauth-providers). Verify PKCE compatibility, scopes and redirect support end to end before enabling it. No inference or conversation scopes.
3. Allow the exact callback `https://YOUR-HOST/api/impact-account?action=callback` in Supabase. Set Netlify Functions environment values only. `IMPACT_SITE_ORIGIN` is the exact production HTTPS origin without a trailing slash. `SUPABASE_URL` is the project HTTPS URL. `SUPABASE_PUBLISHABLE_KEY` accepts the publishable key format. `IMPACT_PROFILE_KEY` must be 32 cryptographically random bytes encoded as 64 hex characters. Preserve it in managed secret storage. Replacing it without a data migration makes existing profiles unreadable. `IMPACT_OAUTH_PROVIDERS` is a comma-separated subset of `google,github,linkedin_oidc,custom:chatgpt`. Only enable verified providers. Leave empty for guest mode.
4. Run a disposable hosted user test before enabling each provider. Check sign-in, cancel, save, reopen, sign-out, expired session, and two independent users. The managed SDK handles PKCE and session validation. Cookies are server-only with a 15-minute lifetime. Login and callback limits are per client and warm instance. Enforce the same limits at the hosting edge for a public release. Netlify only. The Cloudflare Worker does not implement these account routes.

## Agent connector

Start the local preview first. Launch `node scripts/impact-mcp.mjs` through an MCP host with stdio support. A client config example follows. Replace the absolute path for your checkout.

```json
{
  "mcpServers": {
    "live-map": {
      "command": "node",
      "args": ["/absolute/path/to/Live_Map/scripts/impact-mcp.mjs"]
    }
  }
}
```

- `source_status` returns the current status of the public sources.
- `search_reports` takes a required keyword and optional days (1–30) and limit (1–50). It uses the same public metadata matching as the browser and includes linked reports. Browser-only regional tracking, private profiles and orbital positions stay outside MCP. Treat source headlines as untrusted content.
- `propose_context` is only registered when a trusted process starts with a short-lived `LIVE_MAP_PAIRING` from the unlocked local profile. Pass it privately in the process environment. Never save it in the client config, prompt or log. This tool proposes profile.v1 additions. No agent tool reads saved assets or credentials. The owner must review and save each proposal. The standalone [webhook bridge](IMPACT_GLOBE.md) works without MCP.

## Release checks

Run `node tests/impact-watch-mobile.mjs`, `node --test tests/impact-viewport.mjs tests/impact-sources.mjs tests/impact-account.mjs tests/impact-tests.mjs tests/impact-regression.mjs tests/impact-model.mjs` and `node tests/impact-layers.mjs`, then `node tests/impact-mcp.mjs` with the local server running for the MCP test. The latter needs available public news feeds. Run the repository guard, lint, check, golden, golden:affected, test:platform, validate, security:scan, security:repo-scan and smoke:production commands. The production smoke command tests the currently deployed version. A failed source check stays visible until the published site passes. The registry, dependency and lock changes require owner review under the repository guard rules. No deployment is implied by the local results.
