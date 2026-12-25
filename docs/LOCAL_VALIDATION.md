# Local Validation

For deterministic local validation without outbound provider requests:

```powershell
node --test tests/live-map-smoke-validation-tests.mjs tests/live-map-smoke-deadline-tests.mjs
node tests/foundation-tests.mjs
node tests/operational-evidence-tests.mjs
node tests/semantic-globe-weather-tests.mjs
node --import ./tests/offline-network.mjs tests/run-tests.mjs
node scripts/live-map-validator.mjs --offline
node --import ./tests/offline-network.mjs scripts/e2e-smoke.mjs
node --import ./tests/offline-network.mjs scripts/source-explorer-smoke-test.mjs
```

The explicit test preload stubs USGS/EONET/NWS and returns unavailable for other upstreams. Offline validation skips source-URL reachability and reports that omission. It is not production smoke evidence.

Smoke validation requires finite, in-range coordinates or numeric strings unless an event explicitly sets `geographic: false`. Zero is valid. Every event needs a nonblank source label and a valid source URL, including events in partial feeds. The HTTP deadline covers both headers and response body reads.

Live Map expects Node.js 20 or newer and npm. The dependency-free syntax and platform checks can run without installation, but CI Validate also checks the committed manifest and lockfile with:

```sh
npm ci --ignore-scripts --no-audit --no-fund
```

Run this before the checks when reviewing dependency changes. It installs the locked production and development packages without running lifecycle scripts or changing the lockfile. Do not use `--force` or `--legacy-peer-deps` to bypass compatibility failures.

The `electric-sql` Dependabot group combines available version updates matching `@electric-sql/*`; it does not wait for every member to have a release. A one-package update is acceptable when the resulting dependency tree is compatible. PostGIS currently declares an exact PGlite peer: the resolved lockfile versions, rather than matching version numbers or simultaneous manifest edits, determine compatibility. An incompatible one-package update must fail the install check and wait for a compatible resolution. Grouping defaults to version updates; the install check also covers security-update and manual PRs.

## Line Endings

`.gitattributes` stores and checks out text files with LF on every platform. A checkout made before 2026-12-07 on Windows with `core.autocrlf=true` still has CRLF files on disk, and `npm run test:platform` stops at "globe.html is generated from index.html" until they are rewritten. Commit or set aside local changes first, then run once:

```sh
git rm --cached -r -q .
git reset --hard
```

## Standard Commands

From the repository root:

```powershell
node --version
npm --version
npm run check
npm run security:scan
node --check app.js
```

If you are using Command Prompt or a Unix-like shell, the same commands should work.

## Windows Codex PATH Repair

Some Codex Windows shells may omit the system Node install from the process `PATH` even when Node is installed globally. In that state, `node` can resolve to an inaccessible WindowsApps/Codex shim and `npm` may be missing.

Known failing shape:

```text
node -> C:\Program Files\WindowsApps\OpenAI.Codex_...\app\resources\node.exe
node --version -> Access is denied
npm -> not found
```

If `C:\Program Files\nodejs\node.exe` and `C:\Program Files\nodejs\npm.cmd` exist, repair the current PowerShell process with:

```powershell
$env:Path = "C:\Program Files\nodejs;$env:Path"
node --version
npm.cmd --version
npm.cmd run check
npm.cmd run security:scan
node --check app.js
```

Use `npm.cmd` in PowerShell if `npm` resolves to `npm.ps1` and the execution policy blocks script files. This avoids changing the user's machine policy. A non-persistent alternative is:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

After that, plain `npm run check` should work for the current PowerShell process.

## If Node Is Not Installed

Install a current LTS or newer Node.js version that satisfies `package.json`:

```text
engines.node >=20
```

Then open a fresh shell and rerun:

```powershell
node --version
npm --version
npm run check
npm run security:scan
```

Use Node 22.12 or newer for the full development install and golden-path tests because fast-check 5 requires it. Run `npm run test:unit` on Node 22.12 or newer as well. The Validate, golden and Forge staging jobs use Node 22. To run the change-feed proof locally, install Java 17 and save the [TLC 1.7.4 jar](https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar) as `.cache/tla2tools-1.7.4.jar` or set `TLA_TOOLS_JAR` to its absolute path. The runner verifies its SHA-256 before launching Java. Other workflows still exercise the Node 20 runtime. CI remains the authoritative environment, but local agents should first try the PATH repair above before reporting that local validation is unavailable.
# Open News and Social Validation

Run `npm run test:platform` to exercise observation URL normalization, source independence, deterministic storyline grouping, and metadata-only social normalizers. Keep provider feature flags unset during ordinary validation so no external social/video polling occurs.
