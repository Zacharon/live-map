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
3. A timer wakes the Cloudflare Worker every minute. Every five minutes it reads one feed: earthquakes every
   ten minutes, news and disasters every twenty. The minutes between are for work that did not fit.
4. A report nobody saw before is matched with every search. One that became more serious also counts for
   searches that ask for serious ones: a magnitude corrected upwards, or a story that three outlets now carry.
5. Everything new for one browser goes into one notification.

`src/searches/search.js` decides what fits, on the page and on the server, so both agree.

## What it does not do

- **It is not a warning system.** An alert can be hours late or not come. The page says so when alerts are switched on.
- US weather warnings are not sent. Phones receive those from the government directly, and faster.
- Quiet hours are left to the phone. They exist only for alerts in the open workspace (All tools).
- On iPhone and iPad it works only after adding the page to the Home Screen. That is Apple's rule.

## How late an alert can be

| Step | Time |
| --- | --- |
| The source publishes | Not ours. News is collected every two hours |
| Our next look at that feed | Up to 10 minutes for earthquakes, 20 for news and disasters |
| Matching | The same minute for a few browsers. About 10 minutes for 500 browsers with 10 searches each and 100 new stories |
| Sending | At most 10 messages a minute, so about an hour when all 500 browsers get one |
| The push service and the phone | Not ours. A phone that is off gets it later |

So earthquakes and disasters usually come within half an hour of being published and news within three hours. An
alert that could not be sent for six hours is dropped.

## What is stored

| Stored | Why | Until |
| --- | --- | --- |
| The push address and its two keys | To send the message, encrypted so that the push service cannot read it | Alerts are switched off, the push service says the browser is gone, or 90 days without a visit |
| The searches with alerts on, their place as a position rounded to 0.1 degree (about 10 km), without its name | To know what to send | The same, or six failed messages in a row |
| Day and time of the last visit | To forget who left | The same |
| Ids of reports already handled | To alert once | 10 days |
| How many new places one internet address took today, under a scrambled name | So that one visitor cannot take every place | Just after midnight UTC |

No name, mail address or browser type, and no internet address as such. The scrambled name is a SHA-256 hash of
the address (for IPv6 of its first 48 bits) with a random value. While both exist, someone holding the database
could try out addresses against it. The random value is deleted with the counts, and after that nobody can.
Anyone who holds a push address could end its alerts, so push addresses are never shown, logged or returned.

## Limits

Everything fits Cloudflare's free plan, whose limits shaped it: 10 ms of processor time and 50 requests per
run, and one timer of the account's five.

A Worker cannot see how much processor time it used, because its clock stands still while it computes. So each
run adds up what its work costs, at the prices in `src/push/run.js`, and stops at 8 ms. Where it stopped is
written down together with what it did, and the next run goes on from there. Nothing is matched twice, and two
runs never work at the same time. If Cloudflare cuts a run while it sends, up to six messages can go out a second
time. They have the same tag, so the phone replaces the first one.

Measured on a desktop computer with Node 24 on 2026-12-25, not yet on Cloudflare:

| 500 browsers with 10 searches each | Before | Now |
| --- | --- | --- |
| Texts folded to match 4,000 new stories | 14 million | 6,500 |
| Time to match them | about 230 s (from a sample of one in a hundred) | 4 to 6 s |
| Longest run with 100 new stories, after the file is read | 2,300 ms | 5 to 8 ms once warm, 11 to 15 ms for the slowest |
| Reading a news file of 4,000 stories | every 20 minutes | 16 ms when it changed, 0.1 ms when not |

**Reading a changed news file is the one step that cannot be split.** Up to about 2,000 stories it takes less than
10 ms. A full file of 4,000 takes longer, once every two hours. Cloudflare allows a run to go over now and then. If it does
cut that run, nothing is sent twice and earthquakes and disasters go on five minutes later, but news alerts would
not come. The Worker's metrics page shows such runs as "Exceeded CPU limit".

At most 100 new reports are taken from a feed at once. The rest follows at its next turn.

**An address that fails** waits 10 minutes, then 20, 40, 80 and 160, and healthy ones go first. After six failures in
a row, at least five hours, it is dropped. The browser is added again on its next visit.

**Who can use it up.** There are 500 places in total, and the database counts and stores in one step, so requests that arrive
together cannot pass that. One internet address can take ten new places a day. A household, school or
mobile network that shares an address shares those ten. This stops one visitor with a script. It does not stop a determined
person: with real push subscriptions and fifty addresses, or fifty days, all places can still be taken, and new
visitors would read that it is full. Somebody could also send so many changes that the free database reaches its daily
limit, and alerts would pause until midnight UTC. Stopping that needs accounts or a check for robots.

## Setup

None by hand. `wrangler.toml` names a D1 database, `live-map-push-db`, without an id. A deploy connects to it, and
[creates it the first time](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning).
The tables and the sender's key pair are made on the first request, and the private key never leaves the
database.

`src/push/site.js` names the one host that serves alerts. Preview builds are connected to the same database, but run
under other hosts: they answer `{"available":false}` before they touch it, and Cloudflare runs the timer for
production only. If the site moves to another host, change it there and in the page policy (`connect-src`).

Netlify has no such database or timer. Its pages call the Cloudflare copy directly, so that each visitor counts under
their own address. Only `https://liveworldmap.netlify.app` may do that, not its previews.

## Code and tests

`src/push/web-push.js` does the encryption (RFC 8291) and the sender's signature (RFC 8292) with WebCrypto
and no library. `store.js` holds the SQL, `feeds.js` the feeds, `run.js` one run, `client.js` the browser's
side, `sw.js` shows the message and does nothing else.

```bash
node --test tests/push-tests.mjs tests/push-limits-tests.mjs tests/saved-search-tests.mjs
```

The tests open an encrypted message with Node's own crypto, step by step as RFC 8291 tells a browser to. The
code also gave the exact bytes of the RFC's own example when it was written; that example is not in the
repository, because the secret scanner takes its sample key for a real one. The SQL runs on SQLite with Node 22 or later;
with Node 20 the same tests use a stand-in in memory. On 2026-12-24 a real alert was also sent through
Google's push service to Chrome from a local copy.
