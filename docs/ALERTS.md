# Alerts and command palette

Lane A of [PRO_GAPS_PLAN.md](PRO_GAPS_PLAN.md). Code: `src/alerts/`, `src/palette/`, `alerts.css`, `palette.css`.

**Alerts work only while this page is open, in this browser. They can be late or missed. They are not an
emergency service and must not be relied on for safety.** The tool says so on screen.

## Alerts tool (`mountAlerts`)

- Rules are saved in this browser (`liveMapAlertRulesV2`), with settings (`liveMapAlertSettings`) and the inbox (`liveMapAlertInbox`, up to 200 alerts). Nothing is sent anywhere.
- Rule types: `reports` (category, severity at or above, keyword, source), `nearby` (within km of a place, the map centre when the rule was made, or the device), `geofence` (inside a fence from Draw & measure), `quake` (magnitude or more). Filters also apply to the last three types.
- Only loaded reports are checked, and only those with real coordinates for place rules. An unknown severity never matches "at or above".
- A new rule never alerts for what is already loaded: its first look only marks reports as seen. A rule that is off or paused forgets what it saw, so reports that arrived meanwhile are not announced on return. A snoozed rule keeps marking reports as seen without alerting, and a timer wakes it when the snooze ends: reports from the snooze are not announced, later ones are. A report seen as less serious than a rule asks for alerts once when it rises to that. A report dated more than 48 hours ago does not alert when it first appears.
- Device location is asked for only when the person presses "Use my location". It stays in page memory and is never saved or sent.
- Inbox: unread count, mark read, remove, show on map, snooze a rule (1, 4, 24 hours), pause all, quiet hours (may cross midnight, any IANA time zone). Quiet hours hold back the system notification and sound only.
- System notification and sound are off by default. Permission is asked only on the switch click. A burst gives one notification and one tone (4 second batch).
- Place watches keep their own alerts and notifications; this tool does not duplicate them.

### How evaluation runs

There is no shared "reports changed" event. While at least one rule is active, a 15 second timer compares the length of `getState().events` and `getState().lastLoaded`, and evaluates only when they change. It makes no request. With no rules there is no timer. Preferred hook: after each successful load, `document.dispatchEvent(new CustomEvent('livemap:events-loaded'))`, which evaluates at once.

### Other tools push alerts

```js
import { pushAlert } from '../alerts/index.js';
pushAlert({ id, title, body, at, sourceUrl, lat, lon, kind, severity }, { silent: false });
// or, with no import:
document.dispatchEvent(new CustomEvent('livemap:alert', { detail: { id, title /* ... */ } }));
```

`id` and `title` are required; a second alert with the same id is ignored. Text is cleaned, links must be http(s) without credentials, `lat` and `lon` need both. `severity` is critical, high, medium, low or unknown. `silent: true` adds to the inbox without notification or sound. Alerts pushed before the tool is mounted wait (up to 50).

### Nearby

Loaded reports within 10 to 500 km of the map centre or the device, by distance then newest, or newest then distance, with source and age. Absence of reports is not safety, and the view says so.

### Commands

`alerts.open` (view), `alerts.rule-add` (write), `alerts.list` (read), `alerts.nearby` (read), `palette.open` (view).

## Command palette (`mountPalette`)

- Opens with **Alt+P**, a `[data-palette-open]` button, the `palette.open` command or the exported `open()`. Ctrl/Cmd+Shift+P is not used: browsers own it (private window in Firefox and Edge, print in Chrome). `/` and Ctrl/Cmd+K stay with search, Alt+A with the agent.
- Fuzzy search over every registered command, tools (from `tools.open`), preset views (`button[data-preset]`), loaded reports, contacts, watched places, geofences and cities (Natural Earth file, loaded once on first open). Recent commands come first.
- A command with properties gets a form generated from its JSON Schema, checked with the registry's own checker. A `write` command never runs from the list: it shows a confirm step and runs only on "Confirm and run".
- Accessibility: native modal dialog, combobox with `aria-activedescendant`, arrow keys, Home, End, Page Up and Down, Tab wraps inside, Escape goes back then closes, focus returns to where it was, the result count is announced. `?` shows the shortcuts.
