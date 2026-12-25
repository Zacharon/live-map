# Saved searches, and alerts while the page is closed

A search on the first screen is its words, the kinds of report switched on, how serious, and the place with
its distance. "Save this search" keeps it in this browser and marks everything it finds as seen. On later
visits it says how much is new, and opening it marks those reports "New".

"Alert me" sends that one search to the server, which then notifies this browser, also when the page is
closed. Nothing is sent to the server before that, and there is no account.

## How it works

1. The browser asks its owner for permission and gets an address from its maker's push service (Google,
   Mozilla, Apple or Microsoft). The page posts the address and the searches to `/api/push`.
2. The server sends "Alerts are on" at once. If that fails, nothing is stored and the page says so.
3. Every five minutes a timer on the Cloudflare Worker reads one feed: earthquakes every ten minutes, news
   and disasters every twenty.
4. A report nobody saw before is matched with every search. One that became more serious also counts for
   searches that ask for serious ones: a magnitude corrected upwards, or a story that three outlets now carry.
5. Everything new for one browser goes into one notification.

`src/searches/search.js` decides what fits, on the page and on the server, so both agree.

## What it does not do

- **It is not a warning system.** An alert can be half an hour late or not come. The page says so when alerts are switched on.
- US weather warnings are not sent. Phones receive those from the government directly, and faster.
- Quiet hours are left to the phone. They exist only for alerts in the open workspace (All tools).
- On iPhone and iPad it works only after adding the page to the Home Screen. That is Apple's rule.

## What is stored

| Stored | Why | Until |
| --- | --- | --- |
| The push address and its two keys | To send the message, encrypted so that the push service cannot read it | Alerts are switched off, the push service says the browser is gone, or 90 days without a visit |
| The searches with alerts on, their place rounded to 0.1 degree (about 10 km) | To know what to send | The same |
| Day and time of the last visit | To forget who left | The same |
| Ids of reports already handled | To alert once | 10 days |

No name, mail address, IP address or browser type. Anyone who holds a push address could end its alerts, so
addresses are never shown, logged or returned.

## Limits

Everything fits Cloudflare's free plan, whose limits shaped it: 10 ms of processor time and 50 requests per
run, one timer of the account's five. One feed per run, at most 35 messages per run with the rest waiting
for the next, and 500 browsers in total. When it is full the page says so. Measured on a desktop computer, a
run takes about 5 ms once warm. On Cloudflare itself it has not been measured yet. A run that is cut
short repeats an alert rather than losing it.

## Setup

None by hand. `wrangler.toml` names a D1 database, `live-map-push-db`, without an id. A deploy connects to it, and
[creates it the first time](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning).
The tables and the sender's key pair are made on the first request, and the private key never leaves the
database. Netlify has no such database or timer, so it passes `/api/push` on to the Cloudflare copy.
Without the database the route answers `{"available":false}` and the page says alerts are not set up.

## Code and tests

`src/push/web-push.js` does the encryption (RFC 8291) and the sender's signature (RFC 8292) with WebCrypto
and no library. `store.js` holds the SQL, `feeds.js` the feeds, `run.js` one run, `client.js` the browser's
side, `sw.js` shows the message and does nothing else.

```bash
node --test tests/push-tests.mjs tests/saved-search-tests.mjs
```

The tests open an encrypted message with Node's own crypto, step by step as RFC 8291 tells a browser to. The
code also gave the exact bytes of the RFC's own example when it was written; that example is not in the
repository, because the secret scanner takes its sample key for a real one. The SQL runs on SQLite with Node 22 or later;
with Node 20 the same tests use a stand-in in memory. On 2026-12-24 a real alert was also sent through
Google's push service to Chrome from a local copy.
