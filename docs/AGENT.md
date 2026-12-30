# Map agent

Lane E of the [expansion plan](EXPANSION_PLAN.md). The agent can see what is on screen, run the map
through the shared command registry and answer with sources. It is useful with no key.

## What it does

- A dock opened by **Ask the map agent** or **Alt+A** (`/` and Ctrl/Cmd+K stay with search).
  Escape closes it. It has a conversation, suggested requests, a step list (each command, its
  input, result and time), Stop, Approve/Deny cards for writes, Undo view, Clear, and export of
  the last run as JSON or Markdown.
- Every tool call goes through `commands.run(name, input, { actor: 'agent' })`. People's buttons
  use the same registry, so validation and limits are shared.
- Read commands registered by the agent, over data the page already holds: `reports.search`,
  `reports.summary`, `reports.open` (data lookup, no panel), `sources.status`, `view.describe`.
  The integrator registers `map.go`, `map.mode` and panel commands. Layer commands are found by
  name: `layers.list` (read) and `layers.set` (view, `{ id, on }`).

## Modes

| Mode | Needs | Status shown |
| --- | --- | --- |
| Built in | Nothing. No network. | Ready |
| Local model | An Ollama or OpenAI-compatible server on 127.0.0.1, localhost or ::1, and a chosen model | Connected with N models, or why not |
| Server key | Owner configuration below | Ready, or the missing variable names |

**Built in** is a deterministic planner. It understands moving the map to a named place, turning on
layers by keyword, "what changed in the last day/hour/week (here)", briefs, searches, opening a
report id, source status and "what am I looking at". Add "as sceptic", "as scout" or "as editor"
to change role. Anything else gets "I did not understand that, so I did nothing" and a list of
what it can do. Place centres in `src/agent/places.js` are approximate, for navigation only.

**Local model** sends requests only to loopback addresses, with `credentials: 'omit'` and
`redirect: 'error'`. Ollama models tagged `cloud` are refused because they run off the machine.
On a hosted page three things must all allow it:

1. **CSP.** Live Map's `connect-src` (netlify.toml and `src/security-headers.js`) does not list
   loopback, so on the hosted site the browser blocks the request. This was observed in testing
   with a `connect-src 'self'` page. To allow it, the integrator would add
   `http://127.0.0.1:11434 http://localhost:11434` to `connect-src`. Other ports stay blocked.
   That is an owner decision: it lets any script on the page reach that port.
2. **CORS.** Ollama must allow the site's origin: `OLLAMA_ORIGINS=https://<site>`.
3. **Private network access.** Chromium browsers treat a public page calling loopback as a local
   network request and may show a permission prompt or block it. Mixed content does not apply
   to `http://127.0.0.1`, but `upgrade-insecure-requests` behaviour for loopback was not tested.

Running Live Map itself on localhost avoids 2 and 3 for development.

**Server key** uses `/api/agent` (`netlify/functions/agent.mjs` → `src/api/agent-response.js`).
The browser never asks for, accepts or stores a key; preferences hold only mode, role, approval
choice, step limit and the local address, format and model name, each checked against a fixed shape.

## Server configuration (names only)

All of these must hold, or POST fails closed with 503 or 403 and nothing is sent upstream:

| Name | Meaning |
| --- | --- |
| `AGENT_SERVER_ENABLED` | `true` to switch on |
| `AGENT_OWNER_IPS` | Comma list of owner IP addresses. The route compares Netlify's `context.ip`. Request headers are ignored. |
| `AGENT_PROVIDER` | `anthropic` (default) or `openai-compatible` |
| `ANTHROPIC_API_KEY` | Anthropic key (Anthropic provider) |
| `AGENT_OPENAI_API_KEY`, `AGENT_MODEL` | Key and model (OpenAI-compatible provider) |
| `AGENT_OPENAI_BASE_URL` | Optional. HTTPS only. Host must be on the fixed list (api.openai.com, openrouter.ai, api.groq.com, api.mistral.ai, api.together.xyz, api.deepseek.com, api.fireworks.ai) or in `AGENT_PROVIDER_HOSTS` |
| `AGENT_ALLOWED_ORIGINS` | Optional extra origins. The request's own origin is always allowed; a missing Origin is refused. |
| `AGENT_DAILY_REQUEST_LIMIT` (50), `AGENT_DAILY_TOKEN_LIMIT` (200000), `AGENT_RATE_PER_MINUTE` (6), `AGENT_MAX_OUTPUT_TOKENS` (4096, at most 16000), `AGENT_TIMEOUT_MS` (25000) | Budgets and limits |
| `AGENT_ANTHROPIC_EFFORT` | `low` (default), `medium` or `high` |
| `AGENT_ANTHROPIC_FALLBACKS` | `off` to stop refusal fallbacks (see below) |

Anthropic requests go to `https://api.anthropic.com/v1/messages` with `anthropic-version:
2026-10-21`, model `claude-opus-5-5` unless `AGENT_MODEL` is set, `output_config.effort`, and no
sampling or thinking fields. For Opus 5.x, Fable 5.x and Sonnet 5.5 the route also sends
`fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta header: a refused request is
re-run on a fallback model the API picks, billed at that model's rates. Set
`AGENT_ANTHROPIC_FALLBACKS=off` to stop that. The route uses `fetch`, not the Anthropic SDK, because
the project allows no new npm dependencies.

The route: runs `withPublicApiGuard` first; reads the body with a byte cap (`API_MAX_BODY_BYTES`,
16 KiB by default; see "Request size and thinking blocks" below); rebuilds the conversation from
known fields and refuses anything else; builds the system prompt itself; uses `redirect: 'error'`
and a timeout; returns fixed error messages, never the provider's body; logs nothing. Budgets live
in memory per function instance, so a cold start resets them. They limit abuse, they do not
guarantee a bill. `GET /api/agent` returns only enabled, provider, model, missing variable names,
whether this caller is on the owner list, and the limits.

### Request size and thinking blocks

The browser measures the whole request body (role, messages and the command list) in UTF-8 bytes and
keeps it within 16 KiB (`SERVER_BODY_BYTES` in `src/agent/providers.js`). The command list is sent
whole on every request and is the largest part: the analyst role's list is about 10 KB, which leaves
about 6 KB for the conversation. Claude Opus 5.5 checks every thinking block against the system
prompt, the tools and every earlier message, so the browser keeps history append-only:

- every assistant turn is sent with its provider content (`raw`) unchanged, thinking blocks included;
- each command result is cut to 1500 characters, the same way every time, so a result never changes
  between requests;
- when the body is too big, whole earlier exchanges (a person's message and everything up to the
  next one) are dropped from the front. When a new question starts, 6 KB is kept free for its tool
  loop, and the start point then stays put for the whole loop unless the loop outgrows it;
- the current loop is never cut. If it alone no longer fits, the run stops with "This run no longer
  fits server mode's request limit"; start a new question or use a role with fewer commands
  (Scout, Sceptic, Editor).

Fallback turns are echoed as the Messages API asks: a `fallback` block (`from.model`, `to.model`)
stays where it appeared, and `thinking`, `redacted_thinking` and `tool_use` blocks before the last
fallback block are left out. Only tool calls in the echoed content are run. A reply with more than
eight tool calls is echoed as rebuilt text and calls, so no `tool_use` is left without a result.

The output cap counts thinking tokens. A reply that stops at the cap with no answer, or partway
through a command, comes back as a plain message naming the limit; no command from it is run and
its content is not echoed.

Not yet checked against the live API: whether dropping whole exchanges from the front passes the
thinking-block check, and the real size of thinking signatures.

The integrator must add the redirect `/api/agent` → `/.netlify/functions/agent` in netlify.toml.
The Cloudflare Worker has no agent route; there the server mode shows as unreachable.

## Loop and safety

`src/agent/loop.js`: step limit (default 8, max 20), run time (90 s), tokens (24 000, provider usage
or a character estimate) and a per-call timeout (45 s). Unknown commands, commands outside the
role, non-object or invalid-JSON arguments and schema failures go back to the model as errors.
An identical repeated call (same name and arguments in any key order) stops the run. Stop aborts
the model call and denies any pending approval.

**Approval does not depend on the model.** A write runs only when `approve()` resolves to exactly
`true`, which happens only when the person presses Approve. The registry also refuses agent writes
without `approved: true`, and the loop builds that context itself. Approval options: ask before
writes (default), ask before map changes too, or never write. There is no auto-approve.

**Prompt injection.** Report titles, places, source names and feed text are untrusted. Results go
to the model wrapped as `{ untrusted: true, note, data }`, with control and bidirectional
characters, fake role markers and our own data markers removed. Text that reads like an
instruction is flagged. The system prompt says such data cannot instruct or grant permission.
Tests run a model that obeys report text: it cannot write without the person, and unregistered
actions fail. The planner never issues writes.

**Answers.** Every report line carries its id and source link, or says "(no source link loaded)".
Severity, confidence and freshness are separate fields. Coverage notes say absence of reports is not
absence of events. Answers say Live Map does not say what caused the events.

## Roles

Adapted from OSINT Forge's role specs: purpose, command subset, failure behaviour.

| Role | Commands | Built in |
| --- | --- | --- |
| Scout | reads, `map.*`, `overlays.*`, `layers.*` | Adds source status to briefs |
| Analyst | all, writes need approval | Default |
| Sceptic | reads only | Lists weaknesses: unverified, no confidence, no coordinates, single source, older than 3 days |
| Editor | reads only | Longer brief |

## Outside agents

`window.liveMap = { version, commands: { list(), run(name, input) } }`. It is frozen and
non-writable, and every call runs with actor `agent`. Writes wait for Approve in the dock and are
refused if no dock is mounted. A script running in the page can press buttons, so this boundary
supervises well-behaved agents. It does not protect against hostile page scripts.

No MCP stdio script is included. The data lives in the browser tab. A stdio process would have to
fetch and normalise `/api/events` itself and could not see or move the map, so it would duplicate
the data path without doing anything new. Browser agents can use `window.liveMap`.

## Wiring (integrator)

```js
import { mountAgent } from './src/agent/index.js';
// after the registry exists and map/state are ready
const agent = mountAgent({ map, L, host: agentHostElement, getState: () => state, commands, announce, storage: workspaceStorage });
```

Add `<link rel="stylesheet" href="agent.css">`, an empty host element, and the `/api/agent`
redirect. `mountAgent` registers the five read commands (it skips any already registered),
installs `window.liveMap` (pass `exposeWindow: false` to skip), and returns `{ open, close, destroy }`.

## Provenance

| Piece | Source | Licence, revision |
| --- | --- | --- |
| `cleanText` (control characters, surrogate-safe cut) | gods-eye-view `src/data/displayText.js` | MIT, e4f769801 |
| Instruction-like patterns (flag only) | OSINT Forge `osint_forge/governance/pii_sanitizer.py` | Apache-2.0, 24cb276 |
| Role spec shape | OSINT Forge `osint_forge/agents/roles.py` | Apache-2.0, 24cb276 |
| Loopback check, cloud-model refusal | Privacy_Gateway_20261213 `privacy_gateway/config.py` | Owner's project, no licence file, not a git repo |
| Run event shape, export redaction | Agent_Replay_20261015 `src/schema.ts`, `src/redact.ts` | Owner's project, no licence file, d470a4b |
| Bounded body, fixed error messages | TokenBridge `app/api/chat/route.ts` (pattern only) | Owner's project, no licence file, d40ce2a |

These are small rewrites in plain JS, not copies. Vercel AI SDK, assistant-ui, CopilotKit and
web-llm were not used: each needs a build step or a large bundle. web-llm would also download
gigabytes of weights into the browser.

## Tests

`tests/agent-loop-tests.mjs`, `agent-injection-tests.mjs`, `agent-planner-tests.mjs`,
`agent-server-tests.mjs` and `agent-providers-tests.mjs` (node:test, fake models and fetch), plus
the existing `agent-commands-tests.mjs`.

## Known limits

- The planner's grammar is small. Place lookup covers about 80 names plus the app's 60 countries.
- Undo restores the map view and layer states that `layers.list` reported. It cannot restore
  layer states it never saw.
- Server budgets are per instance and in memory.
- The owner check is an IP list. It does not work for owners on changing addresses, or on hosts
  that do not report the client address the way Netlify does.
