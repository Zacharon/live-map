# Five first contributions

Each section is a self-contained issue draft for the **good first issue** label. Search [open issues](https://github.com/Zacharon/live-map/issues) before starting so two people do not work on the same item. Any one fits a single pull request. Use the [local demo](../README.md#run-the-demo) without keys.

## 1. Explain the units in a contact card

**Why** A newcomer may not recognize “kn” or know why a position has two times.

**Start** In [contact-roster.js](../src/map/contact-roster.js), add a short disclosure below the speed and time rows. Explain knots, position time and last contact in plain language.

**Done** The disclosure can be opened with the keyboard. Missing values still say unknown or not supplied. Try Air on a narrow screen. Run `node tests/contact-history-tests.mjs`.

## 2. Make the orbit slider announce its UTC time

**Why** A screen reader currently gets a step number without the corresponding clock time.

**Start** In [orbit-desk.js](../src/map/orbit-desk.js), use the existing calculated timestamp to set the slider's accessible value text in the draw function.

**Done** Arrow keys update the announced UTC time at the start, middle and end of the orbit. Do not change the calculation. Run `node --test tests/explore-desks-tests.mjs`.

## 3. Add a copyable example for the CSV header

**Why** People creating their first price file can easily swap venue and currency.

**Start** In [index.html](../index.html), add one selectable, fictional data row below the Markets header example. Explain the three-letter currency code. Keep the example out of imported prices.

**Done** The example and header together can be pasted into a file and opened by Markets. No data appears until a file is selected. Regenerate the globe with `node scripts/build-globe-page.mjs` and check both pages.

## 4. Show how many prices are in the watchlist

**Why** It is difficult to confirm that a file with multiple instruments loaded completely.

**Start** In [finance-dashboard.js](../src/dashboards/finance-dashboard.js), add instrument and observation counts to the local file status. The parsed map already exposes each series.

**Done** Counts work for one and two instruments, including a shared symbol on two venues. Removing a file or choosing an invalid file clears the counts. Run `node --test tests/explore-desks-tests.mjs`.

## 5. Explain how to stop watching a place

**Why** Someone trying the demo should know how to remove a saved area on a shared computer.

**Start** Try Watch a place with a fictional location, then remove it. Add a short walkthrough to [EXPLORER.md](EXPLORER.md) using the exact labels from the page.

**Done** Verify that refreshing after removal no longer lists the example and that the instructions work at phone width. Avoid real addresses and screenshots with personal data. Run `node --test tests/story-feed-place-watch-tests.mjs`.

For each contribution, include your observed result and run the [project checks](../CONTRIBUTING.md). Mention any environment limits. No issue requires a paid provider, deployment or production credentials.
