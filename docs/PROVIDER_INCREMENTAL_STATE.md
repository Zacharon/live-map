# Provider Incremental State

Phase 2B adds `src/data/providers/provider-state.js`.

Providers can remember:

- last observation date
- last observation value
- last revision timestamp
- last dataset update

The default implementation is in-memory for tests and local cold starts. A durable implementation can replace it later, for example through Netlify Blobs, as long as secrets and raw unnecessary payloads are not stored.

Providers use it to tell unchanged observations from new or revised ones. They must not use it to leave out records that were sent before: every request builds the whole list again, so a record that is left out is lost. SEC filings vanished that way until 2026-12-26.
