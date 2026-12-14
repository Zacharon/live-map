# Find a report and keep it during a failed refresh

Entry: Map list in index.html, using the golden Japan and Chile reports.
Drive: Type Chile in #globalSearch and inspect #globalSearchResults. Clear it. Select the Japan row under #eventList, inspect the source link, export JSON and go back. Use #refreshNow with the fixture failure enabled.
Proof: Only Chile matches the query. The Japan inspector, deep link and export identify the same report. Back clears the link. A failed refresh reports Feed unavailable and keeps the last good list.
Gotcha: A working list can hide a failed refresh. Check status and old-response ordering too. Shared feed changes also affect place watches.
Touches: index.html, src/app-controller.js, src/feed/refresh-lifecycle.js, src/search/global-search.js, src/artifacts/event-artifacts.js
Check: npm run golden:run -- map-feed
