# Country pack and profile pages

`/profile` has one page each for countries, organisations, heads of state and government, and this week's
reports. They link to each other. The address is `/profile?id=<kind>:<id>`:

| Kind | Id | Example |
| --- | --- | --- |
| `country` | ISO code, or a name from our town list | `country:SD` |
| `org` | Wikidata item | `org:Q7184` |
| `person` | Wikidata item, only for people in the pack | `person:Q3874799` |
| `event` | Report id from `/api/events` | `event:usgs:us7000u7lg` |

A report's page works for the seven days the report is in the feed. With `&week=YYYY-MM-DD` it opens the
report from that past week instead ([NEWS_AND_HISTORY.md](NEWS_AND_HISTORY.md)).

## Where the facts come from

[CAIRN](https://github.com/Zacharon/cairn) builds the pack with `cairn pack build` and can replace it every
week on this repository's `country-pack` release. `/api/country-pack` reads that file, so new facts need
no deploy. Until a pack is published, and whenever GitHub does not answer, the page uses
`data/profiles/pack.json`, the copy in this repository. It shows the newer of the two and prints the date.

| Source | Used for | Licence |
| --- | --- | --- |
| [Wikidata](https://www.wikidata.org/) | Countries, borders with neighbours, members, office holders | CC0 |
| [CIA World Leaders](https://www.cia.gov/resources/world-leaders/) | Second source for office holders | Public domain |
| [Wikipedia, list of current leaders](https://en.wikipedia.org/wiki/List_of_current_heads_of_state_and_government) | Third check on office holders; nothing is copied | CC BY-SA 4.0 |
| [World Bank](https://data.worldbank.org/) | Yearly figures | CC BY 4.0 |
| [UCDP Candidate Events](CONFLICT_DATA.md) | People killed in conflict, by month | CC BY 4.0 |
| [Natural Earth](https://www.naturalearthdata.com/) | Which country a report is in | Public domain |

Nothing typed into CAIRN's research side reaches this file. The pack has its own code there and a fixed
list of fields, and `src/profiles/pack.js` here copies known fields only.

## Rules

- **A leader is named only when the sources agree.** Anyone can edit Wikidata, and some World Leaders pages
  are years old. Wikidata and World Leaders have to give the same person for the same office, and Wikipedia's
  list has to have them too, because the first two can be out of date together. When they differ the page names nobody, says so and links the second source.
- **Only heads of state and government have a person page**, and it holds only their office, since when, and
  links to Wikipedia and Wikidata. No birth dates, families, addresses or photos.
- **A report belongs to a country only when its point is inside the border.** Reports at sea within 200 km
  are listed apart, and nothing is guessed. Borders are simplified and show who controls the ground.
- **Conflict numbers are historical.** The page gives UCDP's best estimate with its range and period.
- **Close is not cause.** Reports are linked by place only.

## Updating the bundled copies

```bash
cp <pack from cairn> data/profiles/pack.json
node scripts/build-conflict-summary.mjs     # after scripts/overlays/fetch-ucdp.mjs, or a new pack
node --test tests/profile-tests.mjs
```

Code: `src/profiles/` (reading, places and words, no page access), `src/ui/profile-page.js` (the page),
`src/ui/report-list.js` (report rows, shared with the first screen), `src/api/country-pack-response.js` (the route).
