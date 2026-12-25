# Inspect one country's risk breakdown

Entry: Local /countries page and the handler fixtures for /api/countries and /api/country-risk.
Drive: Use the Japan fixture in tests/golden/country-risk.e2e.mjs. Compare the full score response with a country-filtered request for JPN. Repeat with an unknown code. Open /countries and wait for .country-score-row and Scores loaded in #countriesStatus.
Proof: The filtered response keeps one matching score, distribution warnings and limitations. Unknown codes return 404. Check source status and calculation time. In the browser verify Japan's level against its score, the distribution warning, Methodology and Limits links, and the unofficial rating disclaimer in #countryDisclaimer.
Gotcha: A successful response cannot establish that the disclaimer is visible. Check the rendered page after its own rows load.
Touches: countries.html, src/countries-app.js, src/risk/country-risk.js, netlify/functions/country-risk.mjs, netlify/functions/countries.mjs, src/data/countries.js
Check: npm run golden:run -- country-risk
