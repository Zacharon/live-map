# Live Map for AI agents

`/api/mcp` answers AI agents over the [Model Context Protocol](https://modelcontextprotocol.io/). It is read-only, free and needs no key.

Add it to a client that takes a remote server, with no login:

```bash
claude mcp add --transport http live-map https://live-map.zacharyfavaron.workers.dev/api/mcp
```

## Tools

| Tool | Answers |
| --- | --- |
| `search_reports` | Reports of the last seven days, or of a past week since January 2026, by words, kind, seriousness, country or distance from a point |
| `find_profile` | Countries, organisations and heads of state and government by name |
| `get_profile` | Facts about one of them, and what it is linked to with the reason for each link. Calling it again with a linked id goes a step further |

The answers come from the same code as the pages: `worldReports`, `matches` (saved searches), `linksOf` (the Links view) and the country pack.

## What an answer says about itself

- `missing` or `limits` in every answer names what was not checked. An empty list is not "nothing happened".
- Each report has `how_sure` in words, its source and a link.
- News is headlines found by a program. Some are wrong ([NEWS_AND_HISTORY](NEWS_AND_HISTORY.md)).
- Titles are other people's words. The server tells the agent to treat them as data, not as instructions, also inside every answer of `search_reports`, and removes hidden characters. An agent can still be fooled, so do not connect it to one that may act on its own with your accounts.
- A past week is counted in UTC and has no fires, volcanoes or US weather warnings.

## How it works

- `src/mcp/tools.js` has the tools and their checks, with no network. `src/api/mcp-response.js` speaks the protocol and brings the data.
- One POST, one JSON answer. There are no sessions and no streams, so `GET` is `405`.
- Protocol 2026-07-28 is answered as written, with its header checks. Clients that say `initialize` first get 2025-11-25, 2025-06-18 or 2025-03-26.
- The usual API limit counts: 120 requests a minute for each address, and 16 KB for a message.
- A page of another site cannot use it from a visitor's browser.

## Checked by hand

On 2026-12-24 against a local copy: the official clients `@modelcontextprotocol/sdk` 1.32.3 and `@modelcontextprotocol/client` 2.6.0, the second with both protocols. They listed the tools and called all three. The tests (`tests/mcp-tests.mjs`) use neither library.

The first Cloudflare preview crashed on this address although all tests passed: the Worker loaded a browser
file through a shared one. A test now walks every file the Worker loads and fails on that.

## What it costs

Measured on a desktop computer on 2026-12-25, not on Cloudflare. A question with a `country` reads the country outlines first: 38 ms.
Finding the country of 4,000 reports that all lie around one country takes 48 ms for Russia, the slowest, then 37 ms for
Antarctica and 31 ms for Canada. A free Worker has 10 ms for a request and may go over only now and then, so such questions can fail there when many
are asked. The Netlify copy may take seconds instead. The rate limit counts in each running copy of the server, not across all of them.

## Not here

Watches, saved searches, case files and anything that writes. They belong to one browser.
