# EIA Provider

EIA uses the official API:

- `https://www.eia.gov/opendata/`
- `https://www.eia.gov/opendata/documentation.php`
- `https://api.eia.gov/v2/`

The adapter is `configuration-required` until `EIA_API_KEY` is configured. It uses a controlled dataset allowlist for crude oil inventories, natural-gas storage, refinery utilization, and electricity observations.

Requests use the [EIA API v2 filters and sort order](https://www.eia.gov/opendata/documentation.php) for the two most recent periods. The weekly feeds use the configured series identifier. The daily electricity feed asks for Lower 48 net generation in Eastern time (respondent `US48`, type `NG`, timezone `Eastern`). Its displayed label describes the selection.

The adapter rejects a latest record that does not match the selection. A previous record must match the same selection and units and have an earlier date. Missing values produce no change. A later publication date on a new period does not establish a revision.

EIA records are observations by default. Commodity events are generated only when configured threshold rules identify meaningful changes. Event language must avoid claiming market causality.
