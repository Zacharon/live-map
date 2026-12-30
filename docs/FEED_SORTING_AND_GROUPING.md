# Feed Sorting And Grouping

The event feed supports separate sorting and grouping controls.

## Sorting

Sort modes include:

- newest-reported
- newest-occurred
- recently-updated
- highest-severity
- highest-confidence
- most-corroborated
- attention-priority
- source-freshness
- country

An address or saved view with a sort that is no longer offered opens as highest-severity.

The feed preserves separate timestamps for occurrence, first report, source update, ingestion and verification. A story updated today should not automatically sort as though the event occurred today.

## Grouping

Group modes include:

- none
- domain
- category
- type
- country
- region
- severity
- verification-status
- provider
- hour
- day
- incident

Groups are collapsible and store collapsed preferences in local storage. Group headers show event count, critical count, high count, new event count, latest update and a note when a source in the group is late or incomplete. Critical reports are never counted as high.

## Saved Views

Saved views store dashboard, sort, group, card density, time window and filter state in local storage. No account system is required.
