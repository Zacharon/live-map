# Twelve weeks of Live Map

This is the proposed sequence after the first public preview. Each week has a demonstration someone outside the project can repeat. The targets below are goals. No user counts, partner agreements or launch dates are implied.

**First milestone** — A new visitor can locate a relevant report, find the publisher and explain how recent it is within a minute. The local branch includes a globe, contact replay, a self-hosted satellite catalog, two city summaries, source setup filters and a watchlist with dated ECB reference rates. Hosted availability is checked separately.

| Week | Work | Public evidence to publish |
| --- | --- | --- |
| 1 | Make the first minute clear. Test search, map navigation and report inspection with five first-time users. | A short demo and anonymized counts of successful tasks, including where people got stuck. Target four of five unassisted. |
| 2 | Simplify phone navigation and keyboard access. Invite contributors to take [five starter tasks](docs/STARTER_ISSUES.md). | Phone and desktop walkthroughs plus keyboard steps from search to original source. |
| 3 | Show coverage, age and refresh limits consistently for public feeds. Test the [setup guide](docs/PROVIDER_SETUP.md) on a clean self-hosted installation. | Examples for fresh, partial, delayed, unavailable and unconfigured sources. A failed fetch must never look like zero reports. |
| 4 | Verify air and sea tracks against permitted observations. Keep provider identity through different views. | A reproducible example distinguishing a stationary report, missing samples, a delayed reply and recovery. |
| 5 | Extend UTC playback and camera controls. Test long gaps, near-pole positions, map changes and motion reduction. | One replay in both renderers with equivalent timestamps and no connecting line across missing observations. |
| 6 | Review redistribution of civil orbit data, verify search and evaluate dated imagery. | Verified reference positions, credits and explicit element age. Keep local import when a source cannot be used. |
| 7 | Connect regional weather alerts to an attributed, time-indexed radar layer. | One supported region and one outside coverage. Prove frame timestamps before describing radar as current. |
| 8 | Test the existing Seattle and Chicago summaries with residents. Check whether readers distinguish citywide totals from the current map area. | A privacy and correction review for each feed. Publish aggregates only. Clearly distinguish calls, reports and confirmed outcomes. |
| 9 | Improve news grouping, corrections, saved places and source-linked investigations. | A corrected story updates the original timeline without repeating an alert. Export retains publisher, time and caveats. |
| 10 | Verify report search and filing history with configured feeds. Test the watchlist against published closing prices. Add optional quotes only with confirmed display rights and budgets. | A dated filing and price series with currency, venue and delay visible. No inferred causal or investment claim. |
| 11 | Test optional durable history and private alerts under retention and cost limits. Evaluate Forge using the staging contract. | Restore and delete a test watch, verify opt-out and publish which services are actually connected. Keep the no-account path. |
| 12 | Repeat onboarding with a new cohort. Check accessibility, reliability and contribution friction before a release decision. | Publish outcomes with denominators, external contributions, outstanding gaps, release checks and a rollback procedure. |

## How to help

- Try the [demo](README.md#run-the-demo) without reading the walkthrough. Tell us which label or control you looked for first.
- Pick a [starter task](docs/STARTER_ISSUES.md) and attach a short before/after description to your pull request.
- Suggest a public data source with a sample, attribution, geographic scope, update frequency and terms. A public URL alone is insufficient to establish redistribution rights.

We will report unique volunteer testers, successful tasks, returning testers and outside contributions separately. Exclude maintainers, automated checks and repeat attempts from first-time results. Do not collect private watch locations, contact IDs or API keys.

## Dependencies

Provider activation, paid infrastructure, accounts, background messaging and deployment have separate decisions. Unavailable data stays unavailable. Optional AI summaries must retain direct evidence and show their limitations. Core map and report workflows must work without a model or paid subscription.
