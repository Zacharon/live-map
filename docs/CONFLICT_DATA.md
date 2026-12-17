# Conflict data (UCDP Candidate Events)

Live Map shows located conflict events from the Uppsala Conflict Data Program's **Candidate Events
Dataset**. It is a provisional, dated historical record. It is never called live.

## Source and terms

| | |
| --- | --- |
| Publisher | Uppsala Conflict Data Program (UCDP), Department of Peace and Conflict Research, Uppsala University |
| Download page | https://ucdp.uu.se/downloads/ (checked 2026-12-17) |
| Licence | CC BY 4.0. The download page says all UCDP datasets are "licensed under CC BY 4.0", free of charge, and may be used and redistributed when the listed publications are cited. |
| Citation | Hegre, Croicu, Eck and Högbladh (2020), "Introducing the UCDP Candidate Events Dataset", *Research & Politics*, doi:10.1177/2053168020935257. DEMSCORE funding (Swedish Research Council grant 2021-00162) is acknowledged. |
| Codebook | UCDP Candidate Events Dataset Codebook v1.5 (Högbladh 2026), https://ucdp.uu.se/downloads/candidateged/ucdp-candidate-codebook1.5.pdf |
| API | https://ucdp.uu.se/apidocs/ now needs an access token requested by email. Live Map does not use the API; it uses the open CSV downloads. |

ACLED and NonCommercial sources are not used.

## What is in the snapshot

- Releases: quarterly `26.01.26.09` (January to September 2026) and monthly `26.0.10` (October 2026).
  A later release replaces an earlier one for the same event id.
- Window: events with a start date from 2026-01-01; the latest end date is 2026-11-06. 19,027 events.
- Files: `data/overlays/conflict/ucdp-candidate-located.json` (13,895 events, about 1.6 MB) and
  `ucdp-candidate-approximate.json` (5,132 events, about 0.6 MB).
- Kept per event, as published: UCDP id, type of violence, start and end date, date precision,
  place precision, low, best and high fatality estimates, the dyad and both sides, publisher names,
  UCDP's code status (Clear or a Check flag), country, first-order division, location name, number of
  sources. Coordinates are rounded to 3 decimals.
- Not kept: article headlines, article text and source quotes.

## Precision

UCDP codes place precision 1 to 7 and date precision 1 to 5 (codebook v1.5).

| where_prec | Meaning | Layer |
| --- | --- | --- |
| 1 | exact place | Located |
| 2 | within about 25 km of a known point | Located |
| 3 | district (second-order division) only, marked at its centre | Approximate |
| 4 | province (first-order division) only, marked at its centre | Approximate |
| 5 | a line, region or larger area; UCDP chose a point | Approximate |
| 6 | country only, marked at its centre | Approximate |
| 7 | international waters or airspace | Approximate |

The two map layers have different colours and shapes, and every feature's status text says its place
and date precision. The approximate layer says the mark is not where the event happened. The
investigation tool draws the published 25 km circle only for precision 2; it draws no circle for 3 to 7
because UCDP publishes no radius for them. "Near" links in the link graph use only precision 1 and 2.

## Map layers

`conflict-ucdp-located` and `conflict-ucdp-approximate` in `src/overlays/packs/conflict.js`. Both are
off by default, marked sensitive (so they sit in the Security group, as the pack tests require), load
once (about 2.2 MB in all) and are grouped by the overlay engine at low zoom.

## Rebuild

```
node scripts/overlays/fetch-ucdp.mjs                     # downloads the releases in RELEASES
node scripts/overlays/fetch-ucdp.mjs --from-dir <folder> # uses CSV files already downloaded
```

For a newer release, update `RELEASES` and `WINDOW` in the script and `CONFLICT_AS_OF`,
`CONFLICT_WINDOW` and `CONFLICT_RELEASES` in the pack, then rerun. Each file must stay under 2 MB;
the script stops if it does not. The full-year file may need a narrower window.

## Limits

- Candidate events can change or be dropped before the annual UCDP GED. Events flagged "Check ..."
  are less settled.
- Each event has at least one reported direct death; events without deaths are not in the dataset.
- Coverage follows UCDP's sources and definitions; absence of an event is not absence of violence.
- Not for targeting, tracking or locating people.

Tests: `tests/conflict-data-tests.mjs` (fixture: `tests/fixtures/conflict/`, trimmed real rows with
article text removed).

## Parties without a name

UCDP marks some parties with a code such as `XXX750` instead of a name. Live Map shows these as "party not named by UCDP" and never uses them to link events.
