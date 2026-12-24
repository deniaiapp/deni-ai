# @deniai/one

Deni One: the always-on personal agent of an account. One agent and one continuing
conversation per user, a memory, schedules it runs on its own in the background (their
results land in the conversation), a sandbox computer (terminal and files) and connected
apps (remote MCP servers). It asks for approval before anything that sends, publishes,
pays or deletes. Server-only, except `contract` and `mode`, which are safe in the
browser; consumed as TypeScript source by the web app (`/one/*`, `/api/one/*`).

It is a clean build on its own `one_*` tables (`@deniai/db`, `schema/one.ts`): it shares
nothing with Deni Run (`@deniai/run`, `run_*`), which is being retired.

## Wiring a host

Packages never import an app. A host calls `configureOne()` once before using any module:

```ts
import { configureOne, loadOneConfig, oneUsageBinding } from "@deniai/one";
import { startScheduler } from "@deniai/one/scheduler";

const config = loadOneConfig(process.env);
configureOne({
  db, // any Drizzle Postgres database over the shared schema (@deniai/db)
  usage: oneUsageBinding(usageEngine), // createUsageEngine() from @deniai/billing/server
  config,
  logger: console,
});

const stopScheduler = startScheduler(); // in one or more processes
process.on("SIGTERM", () => void stopScheduler()); // waits for running tasks
```

The host authenticates, rate-limits and maps errors: every function takes the Deni AI
`userId` first and throws `OneError` (`code`, `status`, `message`) for expected failures;
`handleChat` answers them itself as JSON. `config.appUrl` is the `origin` to pass to
`addConnection` / `startSignIn` unless the host derives it from the request. Call
`deleteAccountData(userId)` before deleting a user.

Optional `OneDeps` for tests: `languageModel: (modelId) => LanguageModel` (replaces the
Deni AI API) and `sandbox` (a fake `SandboxProvider`; `null` turns the computer off).
`@deniai/one/testing` creates a PGlite database with the real `public` migrations
(`createOneTestDb`), configures the runtime on the real usage engine
(`configureOneForTest`), and provides `seedTestUser`, `mockModel` / `mockTextModel` (text
and tool-call steps) and `fakeSandbox`.

## Environment (`loadOneConfig`)

| Variable                                          | Meaning                                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ONE_ENCRYPTION_KEY`                              | 32 bytes, base64: AES-256-GCM key of connection secrets and OAuth tokens. Unset: derived from the next one |
| `BETTER_AUTH_SECRET`                              | Platform secret the key is derived from (`sha256("deni-one:v1:" + secret)`)                                |
| `DENI_API_KEY`, `DENI_API_BASE_URL`               | Deni AI API: the upstream of every model. Without the key, chat answers 503 `llm_unconfigured`             |
| `EXA_API_KEY`                                     | Offers the `webSearch` tool                                                                                |
| `E2B_API_KEY`                                     | The computer (one pausable sandbox per account). Unset: no `runCommand` and file tools                     |
| `ONE_COMPUTER_USD_PER_HOUR`                       | Sandbox time charged to the pool (default 0.15)                                                            |
| `ONE_SCHEDULER_CONCURRENCY`                       | Background tasks one process runs at once (default 4, max 16)                                              |
| `BETTER_AUTH_URL` / `NEXT_PUBLIC_BETTER_AUTH_URL` | Public origin (`config.appUrl`): app sign-ins return to `{origin}/api/one/connections/oauth/callback`      |
| `FLIXA_USAGE_WEIGHT_*`                            | Token weights of the usage amount, the same as chat's (`resolveTokenUsageWeights`)                         |

`oneCapabilities()` says what the deployment can do (`llm`, `webSearch`, `computer`); the
agent is only offered tools whose capability is on.

## Modules (`@deniai/one/<path>` resolves to `src/<path>.ts`)

| Path           | What it does                                                                                                                                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract`     | Shapes shared with the web client, the HTTP API table, `ONE_TOOLS`. Browser-safe                                                                                                                                                                                                                                                       |
| `mode`         | The model choice `<model>@<effort>` over the chat catalog. Browser-safe                                                                                                                                                                                                                                                                |
| `index`        | `configureOne`, `isOneConfigured`, `loadOneConfig`, `oneCapabilities`, `oneUsageBinding`, `OneError`, types (implemented in `runtime`, `usage-binding`, `errors`)                                                                                                                                                                      |
| `state`        | `getState` (creates the `one_agents` row on first use), `updateSettings`                                                                                                                                                                                                                                                               |
| `conversation` | `listMessages` (newest 300, large tool outputs as previews), `markRead`, `resetConversation` (start fresh: a marker and `context_from_seq`; `clear` deletes the history)                                                                                                                                                               |
| `chat`         | `handleChat`: the `useChat` streaming endpoint. Stores every message, applies approval answers to the stored message, compacts, reserves and settles usage, stops at 30 steps or the allowance; one turn per account at a time (`busy`)                                                                                                |
| `agent`        | `buildInstructions`, `createTools` (the `ONE_TOOLS`), `toolApproval` (watched: approval card; background: refused with `BACKGROUND_DENIAL`)                                                                                                                                                                                            |
| `compaction`   | Summarizes history past ~60K tokens into `one_agents.summary` with the utility model                                                                                                                                                                                                                                                   |
| `memories`     | `listMemories`, `addMemory`, `forgetMemories` (100 entries of 500 characters)                                                                                                                                                                                                                                                          |
| `cron`         | Five-field parser, `nextCron(expr, timezone, from?)` (time-zone and DST aware), `cronMinGapMinutes`                                                                                                                                                                                                                                    |
| `schedules`    | `listSchedules`, `createSchedule`, `updateSchedule`, `deleteSchedule`, `runScheduleNow` (20 per account, at most every 15 minutes)                                                                                                                                                                                                     |
| `tasks`        | `listTasks`, `cancelTask`, and the queue: `enqueueTask` (one task per schedule slot), `claimTasks` (`FOR UPDATE SKIP LOCKED`), `heartbeatTask`, `finishTask`, `recoverExpiredTasks` (expired lease: `interrupted`)                                                                                                                     |
| `scheduler`    | `startScheduler`, `tick`, `idle`. A task is one background agent run (`generateText`); its reply is appended to the conversation with `metadata.schedule` / `taskId` and sets `unread`                                                                                                                                                 |
| `computer`     | `SandboxProvider` / `SandboxHandle`, `getComputer`, `stopComputer`, `readWorkspaceFile`, `readWorkspaceBytes`, and the tools' `runCommand`, `listFiles`, `writeWorkspaceFile`. Created on first use, paused after 3 idle minutes and after background work, billed by wall-clock time (`sandbox-e2b` is the E2B provider)              |
| `connections`  | `connectionCatalog`, `listConnections`, `addConnection`, `updateConnection`, `removeConnection`, `startSignIn`, `finishSignIn`, `listConnectionTools`, and the tools' `listApps`, `callApp`, `appCallPreapproved` (`mcp`: JSON-RPC over streamable HTTP with SSE answers; `oauth`: discovery, dynamic registration, PKCE; `net`: SSRF) |
| `account`      | `deleteAccountData`: removes the sandbox (rows cascade with the user)                                                                                                                                                                                                                                                                  |
| `testing`      | Test helpers (see above)                                                                                                                                                                                                                                                                                                               |

## Approval

| Call                                                                                            | Watched turn  | Background run |
| ----------------------------------------------------------------------------------------------- | ------------- | -------------- |
| `remember`, `forget`, schedules except delete, `webSearch`, `listFiles`, `readFile`, `listApps` | runs          | runs           |
| `writeFile` to a new path                                                                       | runs          | runs           |
| `writeFile` to an existing path, `runCommand`, `deleteSchedule`                                 | approval card | refused        |
| `callApp` on a tool the server marks read-only, or in the connection's `alwaysAllow`            | runs          | runs           |
| `callApp` on any other tool                                                                     | approval card | refused        |

An approval answer comes back as the assistant message with `approval-responded` parts;
only the answers are taken from it, the calls and their inputs are the stored ones. A new
message of the person closes open cards as denied.

## Usage

One is the product `one` of the shared pool (`@deniai/billing/server`,
`packages/billing/docs/usage-engine.md`). A turn, a background run and a compaction each
reserve an estimate and settle the real amount like a chat request
(`consumeUsage({ product: "one" })`); the reservation's allowance stops the tool loop.
Sandbox time is recorded after it is incurred with `recordOneCost` (metric `computer`,
micro-dollars) and is not paid from Max Mode credits. `getAccess().remaining` (pool or Max
Mode credits left) gates a turn (402 `usage_limit`), a background task (it fails with that
message) and starting the computer.

## Tests

`pnpm --filter @deniai/one test` (vitest, PGlite with the real migrations, mock model,
fake sandbox, a stubbed MCP server with OAuth): cron, schedules, the task queue, scheduler
ticks end to end, chat persistence and approvals, memory, the computer, connections and
per-account isolation.

## Not there yet

- Attachments: only the text of a message is stored and sent to the model.
- A browser, and files outside the sandbox (object storage): the workspace lives on the
  sandbox's disk and is gone if the provider drops the sandbox.
- Notifications outside the conversation (email, push) when a schedule has run.
- Apps that need a pre-registered OAuth client (Slack) or a client ID metadata document;
  only dynamic client registration and bearer tokens are supported. The legacy SSE
  transport is not supported.
- Resuming a stream after a reload mid-turn; the reply is stored when the turn ends.
- The one-turn-at-a-time guard and the open-sandbox table are per process. With several
  web instances two turns of one account can overlap, and a sandbox held by another
  instance is resumed and charged by both (bounded by the provider's 15-minute timeout).
- Requests to a person-named server check the resolved address before the request; a host
  that changes its DNS answer in between is not covered (no pinned-address agent).
