# News by town, and past weeks

The first screen and the profile pages show two things the live sources do not: attacks and protests from
the news, placed on the map, and any past week since 1 January 2026.

[CAIRN](https://github.com/Zacharon/cairn) builds both every two hours and puts them on this repository's
`live-feeds` release. The routes read the files from there, so nothing needs a deploy and nothing costs money.

| Route | File | Kept by the server |
| --- | --- | --- |
| `/api/news` | `news.json`: the last seven days of stories | 15 minutes |
| `/api/history?month=YYYY-MM` | `history-YYYY-MM.json`: one month of earthquakes, disasters and stories | 1 hour, six months at a time |

Without a file they answer `{"available":false,"reason":"not-published"}`, and when GitHub does not answer
`"unreachable"`. The page says "not covered" for the first and "could not check" for the second.

## News

A story is a group of headlines about one kind of event in one place within a day. CAIRN finds them in the
[GDELT Project](https://www.gdeltproject.org/)'s list of world news. How it decides, and how often it is
wrong, is in [CAIRN's own page](https://github.com/Zacharon/cairn/blob/main/docs/live-feeds.md): read by
hand, every mark of its first day was in the right place, and about one story in seven was not the event
it claimed to be.

Rules for showing it:

- **Never rated and never "confirmed".** A row says "Headlines from 4 outlets". Ten outlets often carry one agency's text.
- **How widely a story is reported decides its place in the Top list, and nothing else.** Three outlets or
  more come after the serious reports and before the small ones. It is not shown as a rating.
- **A story that names only a country has no mark.** A dot in the middle of a country says something false.
  It is in the list and on the country's page.
- **A region's mark says it is the middle of the region.**
- **The link goes to the outlet.** Only headlines, links, outlet names and times are stored.
- "Attacks and explosions" is one kind: first headlines seldom know what caused an explosion.

## Past weeks

The date under the globe moves the page to the seven days ending that day. The address keeps it
(`/?week=2026-11-12`), and links to report pages carry it, so an old report can still be opened.

Past weeks hold less than the live week, and the page lists what is left out:

| Kept | Not kept |
| --- | --- |
| Earthquakes of magnitude 4.5 and up (USGS archive) | Smaller earthquakes |
| Floods, tropical cyclones, volcanoes, droughts, serious wildfires (GDACS archive) | Small fires, other storms, icebergs |
| News, from the first day CAIRN ran | Weather warnings, and news before that day |

Earthquakes and disasters are rated by the same functions as live ones (`usgsSeverityScore`, `gdacsSeverityScore`).

## Code

`src/feeds/live-feeds.js` reads both files and turns them into reports. No page access and no network.
`src/feeds/load.js` loads a week for a page. `src/api/feeds-response.js` has the routes and
`src/api/published-file.js` reads any file CAIRN publishes, with a size cap and a fixed list of hosts.
Tests: `node --test tests/news-history-tests.mjs`.
