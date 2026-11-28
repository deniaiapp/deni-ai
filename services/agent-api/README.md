# Flixa Backend

OpenAI API style backend with `/v1/agent/chat/completions` router proxying directly to the Deni AI API (or an OpenAI-compatible upstream for model names without `/`).

Built with **TypeScript**, **Hono**, and **Node.js**.

## Features

- OpenAI-compatible API structure
- Direct HTTP proxying to the Deni AI API: requests are forwarded as they are, without format conversion
- Streaming support (Server-Sent Events)
- Request validation
- Error handling in OpenAI format
- TypeScript for type safety
- Hono web framework (fast & lightweight)
- Node.js 26+ runtime (TypeScript run via `tsx`, production bundle via esbuild)
- Every model of the Deni AI API catalog (OpenAI, Anthropic, Google)

## Prerequisites

- [Node.js](https://nodejs.org) 26 or newer
- [pnpm](https://pnpm.io) 12

## Installation

```bash
pnpm install
```

### API Endpoint

#### POST `/v1/agent/chat/completions`

OpenAI-style agent endpoint (Deni AI API upstream).

**Request Body:**
```json
{
  "model": "openai/gpt-4",
  "messages": [
    {
      "role": "user",
      "content": "Hello, how are you?"
    }
  ],
  "stream": false,
  "temperature": 0.7,
  "max_tokens": 1000
}
```

**Note:** The `model` field uses the `author/model` format of the Deni AI API (e.g., `openai/gpt-6.2-sol`, `anthropic/claude-sonnet-5.5`, `google/gemini-3.8-flash`).

#### POST `/v1/messages`

Anthropic-compatible Messages API endpoint for Claude Code. Requires a direct Anthropic API key and supports `x-api-key` authentication.

**Request Body (Anthropic format):**
```json
{
  "model": "claude-3-5-sonnet-20240620",
  "max_tokens": 1024,
  "messages": [
    { "role": "user", "content": "Hello from Claude Code" }
  ]
}
```

**Response (Non-streaming):**
```json
{
  "id": "chatcmpl-123",
  "object": "chat.completion",
  "created": 1677652288,
  "model": "gpt-4",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "Agent response..."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 10,
    "completion_tokens": 10,
    "total_tokens": 20
  }
}
```

**Streaming Response:**

Set `"stream": true` in the request body. The response will be sent as Server-Sent Events (SSE).

## Environment Variables

Create a `.env` file:

```
PORT=3000
DENI_AI_API_KEY=deni_your_deni_ai_api_key_here
# DENI_AI_API_BASE_URL=https://api.deniai.app/v1
OPENAI_COMPAT_BASE_URL=https://capi.voids.top/v2
OPENAI_COMPAT_API_KEY=a
# Optional performance safeguards
FLIXA_UPSTREAM_TIMEOUT_MS=120000
FLIXA_USAGE_FINALIZE_ASYNC=false
# Usage engine: shared (default) | legacy (rollback) | shadow (compare)
FLIXA_USAGE_ENGINE=shared
ACCESS_LOG_ENABLED=false
CLIENT_SIGNAL_ALLOWED_LOG_ENABLED=false
# Local development only: bypass Flixa API/admin auth and related limits
# FLIXA_AUTH_DISABLED=true
```

`DENI_AI_API_KEY` is required: every `author/model` id goes through the Deni AI API, forwarded as it is. Chat Completions go to `/v1/chat/completions`, `/v1/agent/responses` to `/v1/responses` (sent as a real Responses request, not reshaped; the Deni AI API passes it through to the upstreams that speak the Responses API), and the Anthropic `/v1/messages` endpoints to `/v1/messages` (a native passthrough for Claude models there, so thinking blocks and `cache_control` are not translated). `/v1/agent/responses/compact` goes to its `/v1/responses/compact`, which returns a compacted window (the user's messages and a `compaction` item holding a summary) for the next `/v1/agent/responses` call.
An OpenAI-compatible model name without `/` goes to `OPENAI_COMPAT_BASE_URL`.

`FLIXA_UPSTREAM_TIMEOUT_MS` is an upstream connect/idle timeout. Streaming
requests refresh it whenever a chunk arrives, so a healthy long-running stream
is not cut off by total duration. Set it to `0` to disable it. Access logs and
allowed client-signal console logs can be disabled independently in production;
the in-memory client-signal lookup ring buffer remains available.
Access logs, HTTP error logs, and client-signal logs include a redacted API key
fingerprint (`deni_xxxx…yyyy`) from `Authorization: Bearer` or `x-api-key`; the
full secret is never written. Admin lookup can filter on that fingerprint.
`FLIXA_USAGE_FINALIZE_ASYNC=true` returns token-metered responses without waiting
for settlement. The estimated usage remains reserved until settlement completes.
`FLIXA_USAGE_ENGINE` selects how usage is reserved and settled; see
[Usage engine and rollout switch](#usage-engine-and-rollout-switch).

### Database

Flixa uses the Deni AI Postgres database (`DENI_DATABASE_URL`). Its own tables live
in the `flixa` schema and are defined with Drizzle in the monorepo package
`@deniai/db` (`packages/db/src/flixa/schema.ts`, imported as `@deniai/db/flixa`):
`ban`, `silent_ban_rule`, `silent_ban_hit`, and `usage_reservation` (deprecated:
only the legacy usage path writes it). Deni AI's tables in `public` are owned and
migrated by apps/web; Flixa imports their definitions (`user`, `api_key`,
`usage_quota`, `usage_reservation`, `product_usage`, billing and Max Mode tables)
from `@deniai/db`.
Query with `getDeniDb()` (Drizzle) or `getDeniPool()` (raw SQL) from `utils/deni/db.ts`.

```bash
pnpm run db:generate   # after editing packages/db/src/flixa/schema.ts
pnpm run db:migrate    # applies packages/db/flixa-migrations/ to DENI_DATABASE_URL (.env)
```

Drizzle-kit only manages the `flixa` schema (its journal is
`flixa.__drizzle_migrations`), and deni-ai's only manages `public`. The runtime role
needs no `CREATE` permission: `USAGE` on schema `flixa` plus DML on its tables and on
the Deni AI tables Flixa uses. Flixa's tables reference `public."user"` with
`ON DELETE CASCADE`, so deleting a Deni AI account deletes its Flixa rows.

#### Moving an existing deployment to the `flixa` schema

Releases before the `flixa` schema created `public.flixa_ban`,
`public.flixa_silent_ban_rule`, `public.flixa_silent_ban_hit`, and
`public.flixa_usage_reservation` at runtime. Migration `0000_flixa_schema` moves them
into `flixa`, renames their constraints and indexes, and deletes rows whose account
no longer exists (the new foreign keys would reject them). An old instance that
starts after the move would recreate empty `public.flixa_*` tables and write bans
there, so:

1. Deploy, then let all old instances stop.
2. Right after that, run `pnpm run db:migrate`. Until it finishes, the new
   instances cannot read `flixa.ban` and reject authenticated requests (ban
   checks fail closed with 503).

If `public.flixa_*` tables reappear after the move, an old instance was still
running: copy their rows into `flixa.*` and drop them.

### Quota reservation and interrupted streams

Requests reserve estimated usage units (weighted tokens; 1M units = $0.50 of the
shared monthly pool) in `usage_quota.used` before contacting a provider. Quota
rows, Flixa's `product_usage` rows, and the usage endpoint's `unit` field all use
`units`. The estimate includes the supplied output limit, or the model catalog's
maximum output (16,384 tokens when unavailable). Requests whose estimate does not
fit the remaining allowance receive 429 `USAGE_LIMIT_EXCEEDED`; use a smaller
output limit or wait for in-flight requests to finish. The usage endpoint includes
active reservations in `used`.

Successful responses replace the reservation with provider-reported usage.
Rejected upstream requests refund it. Interrupted streams preserve reported usage
and estimate missing input/output from request content and received text, reasoning,
and tool-argument deltas. UTF-8 bytes / 4 is an approximation; cached history,
media, and hidden reasoning may differ, so this is not an exact provider-token
cap. Actual usage above an estimate is still recorded and blocks subsequent work.

### Usage engine and rollout switch

Flixa and Deni AI chat share one usage engine, `createUsageEngine()` in
`@deniai/billing/server` (`utils/deni/usageEngine.ts` binds it to this service's
Drizzle database on the same `pg` pool). The behaviour of both paths and every
difference between them is in
[`packages/billing/docs/usage-engine.md`](../../packages/billing/docs/usage-engine.md).

| `FLIXA_USAGE_ENGINE` | Reserve / settle | `GET /v1/deni/usage` | Writes |
| --- | --- | --- | --- |
| `shared` (default) | Shared engine: team usage policy, Max Mode credits (past the pool), deletion-pending accounts refused, reservation recovery | The web app's usage summary, same contract shape | `usage_quota`, `public.usage_reservation` (product `flixa`), `product_usage`, credit lots |
| `legacy` | Previous raw-SQL path (`utils/deni/usage.ts`), for rollback | Legacy `getDeniUsageInfo` | `usage_quota`, `flixa.usage_reservation`, `product_usage` |
| `shadow` | Legacy is authoritative; the shared engine runs the same reservation in a transaction that is always rolled back | Legacy | Legacy only |

In `shadow`, a difference in the allow/deny decision, the reserved amount, or the
remaining allowance is logged as one JSON line,
`{"level":"warn","event":"flixa_usage_shadow_mismatch",...}` with both views, and
a failed dry run as `flixa_usage_shadow_error` (it never blocks the request).
Unknown values fall back to `shared` with a warning.

With `shared`, a running request refreshes its reservation's `observed_amount`
every 30 s. If the process dies, the reservation is recovered once it has been
silent for 15 minutes, at the observed amount (an abandoned estimate is never
billed): by the web app's usage and meter job, or by this service, which schedules
a recovery run after a failed settlement. Max Mode credits are no longer sold and
nothing tops them up; Flixa settlements spend the credits an owner still has.

Before switching an environment to `shared` or `shadow`, apply the `public`
migration `0075_usage_reservation_product` (an additive `product` column) from
`@deniai/db`. Rollout: `shadow` in production, review the warnings, then
`shared`; `legacy` stays available for one release.

Legacy receipts in `flixa.usage_reservation` make the legacy settlement idempotent
and prevent old refunds from affecting a newly reset month or tier. On process
termination or a DB settlement failure, the reserved estimate remains charged;
outstanding receipts are retained for reconciliation. Do not blindly delete/refund
them: provider work may already have completed. Receipt IDs are included in
settlement failure logs. The accounting tests (`usage-accounting`,
`usage-engine-integration`, `usage-engine-parity`, `usage-engine-shadow`) use an
isolated PostgreSQL/WASM database with the real migrations and never connect to
`DENI_DATABASE_URL`.

### Client IPs and reverse proxies

IP rate limits, admin audit logs, and `ADMIN_IP_ALLOWLIST` use the actual socket
peer (Node's `socket.remoteAddress`) by default. Forwarded headers are ignored unless that peer matches
`TRUSTED_PROXY_IPS` (comma-separated exact IPv4/IPv6 addresses or CIDRs).

For a local reverse proxy, for example:

```env
TRUSTED_PROXY_IPS=127.0.0.1,::1
CLIENT_IP_HEADER=x-forwarded-for
```

Use the actual proxy addresses in your deployment. The default `x-forwarded-for`
chain is walked from right to left through trusted proxies, stopping at the first
untrusted hop. `CLIENT_IP_HEADER=x-real-ip` or `cf-connecting-ip` is also supported,
but only configure these when the trusted proxy overwrites that header. If trust
is not configured behind a proxy, clients share that proxy's IP rate-limit bucket.
This setting identifies trusted infrastructure; it does not require end users to
have fixed IPs or enable the optional admin allowlist.

Basic authentication on every protected admin route shares the same IP attempt
bucket as `POST /admin/login`. Valid cookie sessions do not consume that bucket.

### Codex custom provider

Codex only sends `Authorization: Bearer` when the provider has `env_key` or
`requires_openai_auth = true`. If both are unset, Codex assumes the provider
needs no auth and POSTs `/v1/agent/responses` with no key — this backend
returns `401 missing_api_key`.

```toml
model = "gpt-5.6-luna"
model_provider = "flixa"

[model_providers.flixa]
name = "Flixa"
base_url = "https://YOUR_FLIXA_HOST/v1/agent"
wire_api = "responses"
env_key = "FLIXA_API_KEY"
requires_openai_auth = false

# Windows Codex TUI (Start menu / shortcut) often cannot see a PowerShell $env:.
# http_headers is sent on every request without an environment variable.
[model_providers.flixa.http_headers]
Authorization = "Bearer deni_..."
```

```bash
export FLIXA_API_KEY="deni_..."
```

On Windows the file is `%USERPROFILE%\.codex\config.toml`. Restart Codex TUI
after saving. A `codex-tui` 401 with `hasAuthorization: false` means this
provider block is missing or the process has an empty `FLIXA_API_KEY`.

Do not point the built-in `openai` provider at Flixa via `openai_base_url`
unless you also send a Deni API key. ChatGPT login tokens are not Flixa keys.

### Education accounts

An account with a verified email on a restricted educational domain (`.edu`,
`.ac.jp`, `.ac.uk`, and the rest of `ALLOWED_EDU_DOMAIN_SUFFIXES` in the shared
`@deniai/billing` package, which Deni AI's sign-up allowlist also uses) is treated as Go at no charge when it has no paid
or team plan, matching Deni AI. Guest accounts never qualify.

### Client access policy

After an API key is validated, `middleware/validateAgentAuth.ts` checks which
client sent the request (`utils/deni/clientSignal.ts`):

- **Free and Go:** only Codex, Claude Code, OpenCode, Zed, and Flixa may call the
  API. Legacy AI SDK User-Agents (`ai/…`, `ai-sdk…`) get a `403
  client_update_required`; any other client gets a `403 missing_client_signal`
  (`type: insufficient_plan`, with `tier` and `upgradeUrl`) that says Plus or
  higher can use other apps. Neither bans the account. These are logged as
  `legacy_update_required` and `missing_rejected`.
- **Plus, Pro, and Pro for Teams:** any client may call the API, including
  external apps built on the AI SDK. These requests are logged with the
  `plan_allowed` outcome in `/admin/lookup`.
- **Every plan:** existing bans and admin silent-ban rules still apply, and
  banned accounts keep getting the generic `403 service_unavailable` message,
  which does not say why. If the
  plan cannot be read, the request fails with `503 db_error`; nobody is banned
  because of an unknown plan.

Set `FLIXA_AUTH_DISABLED=true` only for local development when you need to test
upstream requests without a Deni API key or database-backed account. It
bypasses Flixa API-key authentication, client-signal and ban enforcement,
billing/tier/quota checks, rate limits, and `/admin` authentication. Request
shape validation and upstream provider credentials are still required. The
server logs a prominent warning when this mode is enabled; never enable it on
an internet-facing or production instance. Optionally set
`FLIXA_AUTH_DISABLED_USER_ID` to choose the synthetic user id used internally.

## Supported Models

This backend serves the models of the Deni AI API catalog (`utils/agent/models.ts`):

- OpenAI models (`openai/gpt-6.2-sol`, `openai/gpt-6-luna`, ...)
- Anthropic models (`anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, ...)
- Google models (`google/gemini-3.8-flash`, `google/gemini-3.5-flash-lite`)

## Usage

### Start Server

```bash
pnpm start
```

For automatic restart after a server crash:

```bash
pnpm run start:supervised
```

Pass server arguments after `--` when needed:

```bash
pnpm run start:supervised -- --port 3000
```

The supervisor restarts only non-zero exits, uses a bounded backoff, and stops
without restarting when you press Ctrl+C.

For development with auto-reload:

```bash
pnpm dev
```

To build and run the bundled server:

```bash
pnpm run build
pnpm run start:dist
```

### Type Checking

```bash
pnpm run typecheck
```

### Tests

```bash
pnpm test
```

## Project Structure

```
services/agent-api/
├── server.ts                  # Main server file (Hono + Node.js)
├── tsconfig.json              # TypeScript configuration
├── routes/
│   └── v1/
│       └── agent.ts           # Agent router (direct proxy)
├── middleware/
│   ├── validateRequest.ts     # Request validation
│   └── errorHandler.ts        # Error handling
└── package.json
```
