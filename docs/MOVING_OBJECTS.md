# Moving Objects

Moving objects are normalized separately from events.

Supported object types:

- `aircraft`
- `vessel`

Moving objects use `recordKind: moving-object` only at the UI/schema boundary and are not mixed into incident deduplication, event clustering, or Country Risk Score calculations.

The `/api/moving-objects` endpoint requires a bounded viewport. Global requests are rejected. A viewport is `south,west,north,east` as four plain decimal numbers; its area must be at most 400 square degrees.

Responses are cached per rounded viewport and type for 25 seconds, whatever the `limit`; the limit is applied after the cache. Each provider request is server-side and bounded by a 12-second timeout (OpenSky and the public tracking fetch alike). A provider that errors or times out shows as `provider-unavailable` and the other providers' objects are still returned. When no provider succeeded and at least one failed, the endpoint answers 502 with the same JSON envelope.

Response data includes object identity, observation time, received time, coordinates, altitude where available, speed, heading, vertical rate, status, display name, classification, source, age, stale flag, and sanitized provider metadata.
