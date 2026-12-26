# Watch a place without duplicate alerts

Entry: Golden map centered at 35.60 N, 140.10 E with an existing report.
Drive: Expand #placeWatchPanel, enable fixture notifications, enter Golden harbour in #placeWatchName, submit #placeWatchForm and close the panel. Use #refreshNow with one new nearby and one distant report. Reload.
Proof: #placeWatchList shows a 100 km watch. Saving sends zero alerts. The nearby addition alerts exactly once. Reload restores the watch without repeating the alert.
Gotcha: Existing and distant reports must stay silent. Use the stubbed browser context. Recheck map-feed if refresh changes.
Touches: index.html, src/alerts/place-watch.js, src/ui/place-watch-controller.js
Check: npm run golden:run -- place-watch
