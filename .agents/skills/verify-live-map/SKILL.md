---
name: verify-live-map
description: Verify Live Map report search, place watches and country risk changes with local fixture journeys and golden proofs. Use for affected UI or API work, never as authorization for live access or release.
---

# Verify Live Map

Read AGENTS.md and its required sources. Use the repository root. Run `node scripts/golden.mjs affected --files <comma-separated-paths>` with actual changes including untracked ones. The current entries and shared files in golden/paths.json own coverage. Run all affected paths, including those without a card. Keep the native `npm run golden:affected` check for imported dependencies and deletions.

- [Find, inspect and refresh reports](references/map-feed.md)
- [Save a place and receive one alert](references/place-watch.md)
- [Check one country's score and limits](references/country-risk.md)

## Doctor and launch

Use an isolated checkout with locked dependencies. Check `node -v`, `npm ls --depth=0` and `npm run golden`. The browser proofs need Chromium or Edge. If necessary set GOLDEN_BROWSER to the installed executable. Never relock or bypass a failed check. Read the selected test first. Run its Check from the root. The harness launches the local fixture or invokes handlers with stub data. Keep notification tests in the fixture.

On Windows, use Playwright's headless shell. With installed Edge or full Chromium, browser proofs can fail with `EPERM ... live-map-golden-*` because the browser still holds its temporary profile when the test deletes it. In Git Bash:

```sh
export GOLDEN_BROWSER="$(cygpath -m "$(ls -d "$LOCALAPPDATA"/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell.exe | sort -V | tail -1)")"
npm run golden:run -- country-risk
```

An `EPERM` cleanup error is still a failed run. Switch the browser and run it again. Do not report it as a pass.

## Evidence and cleanup

Record git revision, changed files, exact command, exit and each e2e, companion and model result outside the served root. Keep failure output. Check the observable proof and run the required AGENTS.md checks. An API proof leaves any untested UI open. Close only this run's browser and server if interrupted. Preserve logs and avoid real notifications, live feeds and deployments.
