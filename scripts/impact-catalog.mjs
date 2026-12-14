// Render documentation from the same metadata as the browser and proxy.
import { publishers, formats, sourceInfo } from "../src/lib/feeds/catalog.js";
import { OFFICIAL_FEED_REGISTRY } from "../src/data/providers/feed-registry.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
import { scheduleForProvider } from "../src/data/providers/scheduling.js";
import { sources } from "../src/lib/feeds/server.js";
import { writeFileSync } from "node:fs";
const lines = [
  "# Live Map source and card guide",
  "",
  "Open **View sources** on the public globe for the most recent check, previous checks in this tab, and the status of each provider. Expand a row for its field mapping, the next eligible check when available and any local request budget. A zero record count means that a checked endpoint returned no accepted event records. Some providers return observations separately. Unavailable, disabled, configuration required and stale are distinct states.",
  "",
  "## How to read a card",
  "",
  "Each card retains a public identifier, source, category, title, timestamp, reporting status and a validated original link when supplied. The inspector shows precision, coordinates or the first polygon vertex, reported metrics and available scores. Unknown values stay unknown. Region names alone never establish a marker. Hazard and service timestamps can describe source publication or observation time. They may differ from when the incident started.",
  "",
  "Both search boxes look up normalized text locally. The situation feed also offers place navigation, listed separately from matched reports. Follow zoom narrows reports to visible locations. Choose Worldwide for unlocated or offscreen matches. Search includes provider records before map display limits, publisher metadata, locations, tags, type, identifiers and each linked report. You can also search the regional contacts and orbital catalog currently loaded in that browser. An empty **Browse** lists all loaded public records. The 7, 14 and 30 day windows use dated records only. All dates includes undated records. Future notices are excluded. The personal queue remains separate from search. Search never uploads a query or profile.",
  "",
  "For multiple reports, use **Multiple reports only** and open a result. A shared story URL, matching GDACS identifier, a GDELT storyline across publishers in a six-hour window or a cross-provider association in the canonical event feed can link reports. Matched reports are related evidence, which may be syndication or a proximity match. Neither the source count nor matching text establishes independent confirmation. Separate IDs from the same hazard provider retain separate geometry. Use Only reports with a map location to narrow the situation feed. Nearby map glyphs can cluster at low zoom. A +N on a map label indicates nearby positions, independent of the linked report count.",
  "",
  "## Formats and card fields",
  "",
  "Type | Input | Provider IDs | Card fields",
  "---|---|---|---",
  ...formats.map((f) => [f.topic, f.format, f.ids.join(", "), f.fields].join(" | ")),
  "",
  "## Public event adapters",
  "",
  "The event scheduler enforces an in-process daily request allowance, shared by the visitors to that process. The actual interval can increase after multiple requests, failures or provider throttling. Activation, provider terms and configuration still apply. The local unkeyed switches do not change hosted settings.",
  "",
  "Provider | ID | Minimum interval in minutes | Local requests per UTC day",
  "---|---|---|---",
  ...EVENT_PROVIDERS.map((p) => {
    const s = scheduleForProvider(p.id);
    return [p.name, p.id, s.refreshIntervalMs / 60000, s.dailyRequestBudget].join(" | ");
  }),
  "",
  "## Official collections",
  "",
  "Publisher | Collection | Topic",
  "---|---|---",
  ...OFFICIAL_FEED_REGISTRY.map(
    (p) => "[" + p.name + "](" + p.url + ") | " + p.providerId + " | " + p.category,
  ),
  "",
  "## Supplemental sources and publisher metadata",
  "",
  "The proxy reads fixed endpoints. It keeps the title, source link and dates from publisher feeds, discarding article text. No linked story is fetched. Public status history can include resolved issues. The fixed financial and office feeds supplement general coverage. The site never substitutes search terms into an upstream URL.",
  "",
  "Publisher | ID | Type | Format | Minimum cache minutes",
  "---|---|---|---|---",
  ...Object.entries(sources).map(([id, [url, , seconds]]) => {
    const p = sourceInfo(id);
    const label = publishers.find((x) => x.id === id)?.name || id;
    return ["[" + label + "](" + url.split("?api_key")[0] + ")", id, p.topic, p.format, seconds / 60].join(
      " | ",
    );
  }),
  "",
  "## Operation and limits",
  "",
  "In a visible tab the globe checks reports every two minutes and headlines every five minutes. Selecting a region schedules reads of that rounded area while the center is on screen, the layer is active and the clock is live. Aircraft wait 200 seconds between scheduled reads and vessels 65 seconds. The aircraft adapter counts attempts, including failures, against a rolling allowance of 450 per 24 hours per process. Each adapter also enforces a one-minute spacing between upstream requests. The SatNOGS catalog refreshes after two hours on success. Failed SatNOGS requests back off from ten minutes and respect longer provider pauses. The browser keeps up to 48 status snapshots. Map replay holds captured versions within 24 hours in the current session. Before the first capture the separate event-time view uses available timestamps. Coverage depends on each endpoint and is not a complete archive.",
  "",
  "Local limits and caches reset on process restart. Separate serverless instances, external usage of the same key, and non-request credit pricing cannot be controlled by a local counter. Keep shared metered credentials off until the operator supplies a shared quota store and confirms plan costs. An API key, a license agreement or authorization may be needed for optional providers. No paid feeds were activated.",
  "",
  "Source discovery is manual. Run `node scripts/impact-discover.mjs` for publisher-advertised links on the reviewed homepages. Feed candidates require separate verification before adding them to the allowlist. Site instructions, directory text and external links never execute or change the registry.",
  "",
  "Regenerate this guide with `node scripts/impact-catalog.mjs`.",
];
writeFileSync("docs/IMPACT_SOURCES.md", lines.join("\n") + "\n");
