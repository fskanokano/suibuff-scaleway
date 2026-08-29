---
name: suibuff-scaleway
description: Deploy and maintain freebuff2api (OpenAI-compatible) on Scaleway Serverless Functions with minimal-change adapter. Use for Scaleway handler mapping (event ↔ Request/Response), env var compatibility (FREEBUFF_TOKEN, FREEBUFF_API_KEY, CODEBUFF_API, RELAY_KEY), local emulation, packaging (zip), console/CLI/serverless-framework deploys, streaming (SSE buffered) vs Containers (chunked), billing/free-tier (1M req + 400k GB·s, cost-manager/billing-alerts) and troubleshooting 428/429/410.
---

# suibuff-scaleway Skill

Minimal-change port of `pingmike2/freebuff2api-wokers` (`worker.js v1.8.10.2`) to Scaleway Serverless Functions. Single adapter file `handler.js` + 6 needle patches in `worker.js`; all forwarding logic (session/agent-runs, Anthropic/Responses, healthz, dynamic models, cooldown) kept byte-identical.

## When to Use

- User asks: "scaleway freebuff / suibuff scaleway / deploy freebuff2api to Scaleway / handler.handle / FREEBUFF_TOKEN on Scaleway / serverless functions vs containers"
- Need to explain or validate `handler.js` (`eventToRequest` / `responseToScaleway` / `buildEnv` / `handle`) or the 6-patch diff in `worker.js`
- Need to run local仿真 (`@scaleway/serverless-functions serveHandler`), `zip -r function.zip`, `scw functions ...`, or `serverless-scaleway-functions`
- Troubleshoot `428 waiting_room_required` / `429 rate_limited` / `410 model_unavailable` / `invalid API key` / streaming
- Answer billing: is it free? how to check free-tier usage via Cost Manager / Billing alerts / Invoice / API (as of 2026-08-29, pricing effective 2026-06-01)

## Decision Trees

### Need to deploy?

```
Need deploy?
├─ Functions (fast cold start, buffered SSE) → this skill (handler.handle)
│  ├─ Console zip → handler.handle / node22 / 256MB / 300s
│  ├─ CLI → scw functions function create/upload/deploy
│  └─ Framework → serverless.yml handler: handler.handle
└─ Containers (true chunked SSE) → worker.js + server.js → scw containers
```

### Need env vars?

```
Need env?
├─ FREEBUFF_TOKEN (comma/newline, token:uid) → Secret
├─ FREEBUFF_API_KEY / API_KEY (default freebuff-default-key) → Env or Secret
├─ FREEBUFF_DEBUG=true → verbose
├─ CODEBUFF_API (relay override) → Env, auto x-relay-key if RELAY_KEY set
└─ RELAY_KEY → Secret, injected as x-relay-key
```

### Need streaming?

```
Need streaming?
├─ Functions → buffered (full SSE string in one 200) — client still valid, not true chunked
└─ Containers → true chunked (server.js reader→nodeRes.write)
```

## Key References

| Path | Role |
|------|------|
| `worker.js:1` | `DEFAULT_CODEBUFF_API` + `getCodebuffApi`/`getRelayKey`/`isDebug` |
| `worker.js:771` | `up()` with `x-relay-key` + dynamic base |
| `worker.js:402` | `fetch(request, env)` sync env→process.env |
| `worker.js:465` | `parseAccounts` fallback to `process.env` |
| `worker.js:2221` | `getApiKey` fallback |
| `handler.js:18` | `eventToRequest` |
| `handler.js:58` | `responseToScaleway` |
| `handler.js:82` | `buildEnv` |
| `handler.js:99` | `handle(event,ctx,cb)` |

## Minimal Patches (worker.js diff)

1. Top: `CODEBUFF_API` → `DEFAULT_CODEBUFF_API` + 3 helpers
2. `up()`: dynamic base + `x-relay-key`
3. `fetch` entry: `env→process.env` sync
4. `parseAccounts`: `process.env` fallback
5. `getApiKey`: alias + fallback
6. `executeChat`/`executeCodeReview`: `getCodebuffApi(env)` + relay header + `isDebug`

All other lines (models, session queue 300ms, agent-runs, pipe helpers, 2200+ lines) unchanged.

## Local Test

```bash
npm i
FREEBUFF_TOKEN=... FREEBUFF_API_KEY=test npm run dev
curl http://localhost:8080/healthz
curl http://localhost:8080/v1/models -H "Authorization: Bearer test"
```

## Scaleway Handler Contract

- Handler string: `handler.handle` (file `handler.js`, export `handle`) — see [Handlers reference](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-handlers/)
- Event: `{ httpMethod, path, headers, queryStringParameters, body, isBase64Encoded, requestContext }` (from `framework/local/event.ts`)
- Return: `{ statusCode, headers, body, isBase64Encoded }` or via `callback(null, resp)` — see [Code examples](https://www.scaleway.com/en/docs/serverless-functions/reference-content/code-examples/)
- Local: `serveHandler(handle, 8080)` — see [Local testing](https://www.scaleway.com/en/docs/serverless-functions/reference-content/local-testing/)

## Billing & Free Tier (as of 2026-08-29, effective 2026-06-01)

- Free tier per account/month: **1M requests + 400k GB·s** → suibuff personal (~90k req/mo, 256MB×3s) = **€0**. See `BILLING.md`.
- Over free: **€0.15/1M req + execution €0.000017/GB·s, provisioned €0.000005/GB·s** (before tax); egress/logs free.
- Check via **Cost Manager** (`Billing → Consumption → Cost Manager` filter Serverless) / **Invoice Free Tier** block / **Billing Alerts** (SMS/Email/Webhook) / `GET /billing/v2beta1/consumptions` / **Cockpit** metrics. No `min_scale` (keep 0) avoids provision cost.

## Troubleshooting

- `401 Invalid API key`: check `FREEBUFF_API_KEY` vs `Authorization: Bearer` / `x-api-key`
- `428 waiting_room_required` / `409 session_superseded`: session expired/superseded, adapter auto-creates new instance (forceCreate=true) and retries
- `429/queue`: rate-limited, cooldown via `parseCooldown` (reads `retryAfterMs`), multi-account rotates
- `410 model_unavailable`: official paused (e.g. `minimax-m3`), returns `unsupported_model` immediately, no retry
- `Deploy fails handler.handle not found`: ensure zip contains `handler.js` at root, not nested folder; runtime `node22` with `type:module`
- SSE looks not streaming: expected on Functions (buffered); use Containers for true chunked
- `Bill not €0?`: check Cost Manager + Invoice Free Tier + Billing Alerts; see `BILLING.md:2` (Cost Manager / Alerts / API)

## Repo Layout

```
suibuff-scaleway/
├── handler.js   # adapter (120 lines)
├── worker.js    # patched v1.8.10.2 (6 patches)
├── package.json # type:module, @scaleway/serverless-functions devDep
├── README.md    # full guide
└── .opencode/skills/suibuff-scaleway/SKILL.md  # this file
```
