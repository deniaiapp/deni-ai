/**
 * The shapes Deni One's server and its web client share. Pure types and constants: safe
 * to import in the browser (`@deniai/one/contract`). Dates are ISO strings.
 *
 * HTTP API (served by the web app under `/api/one`, JSON unless noted; errors are
 * `{ error: OneErrorCode, message?: string }` with a 4xx/5xx status):
 *
 * | Method and path                    | Body                                   | Answer                                   |
 * | ---------------------------------- | -------------------------------------- | ---------------------------------------- |
 * | GET    state                       |                                        | OneState                                 |
 * | PATCH  state                       | { timezone?, mode?, instructions? }    | OneState                                 |
 * | GET    conversation                |                                        | { messages: OneMessage[] }               |
 * | POST   conversation/read           |                                        | { ok: true }                             |
 * | POST   conversation/reset          | { clear?: boolean }                    | { messages: OneMessage[] }               |
 * | POST   chat                        | OneChatRequest                         | AI SDK UI message stream (`useChat`)     |
 * | DELETE memories                    | { ids: string[] }                      | { memories: OneMemory[] }                |
 * | POST   schedules                   | OneScheduleInput                       | { schedule: OneSchedule } (201)          |
 * | PATCH  schedules/:id               | Partial<OneScheduleInput>              | { schedule: OneSchedule }                |
 * | DELETE schedules/:id               |                                        | { ok: true }                             |
 * | POST   schedules/:id/run           |                                        | { task: OneTask } (202)                  |
 * | GET    tasks                       |                                        | { tasks: OneTask[] }                     |
 * | POST   tasks/:id/cancel            |                                        | { task: OneTask }                        |
 * | GET    connections                 |                                        | { connections, catalog }                 |
 * | POST   connections                 | OneConnectionInput                     | { connection, authorizeUrl? } (201)      |
 * | PATCH  connections/:id             | { enabled?, alwaysAllow? }             | { connection }                           |
 * | DELETE connections/:id             |                                        | { ok: true }                             |
 * | POST   connections/:id/sign-in     |                                        | { authorizeUrl: string }                 |
 * | GET    connections/:id/tools       |                                        | { tools: OneConnectionTool[] }           |
 * | GET    connections/oauth/callback  | (browser redirect: `state`, `code`)    | 302 to `/one/apps?connected=` or `error=`|
 * | GET    computer                    | `?files=1` lists the workspace         | { computer, files? }                     |
 * | POST   computer                    | { action: "stop" }                     | { computer }                             |
 * | GET    computer/file?path=         | `&download=1` answers the bytes        | { path, content } or the file            |
 */

import type { UIMessage } from "ai";

/** Stable error codes of the API; the client translates them. */
export type OneErrorCode =
  | "unauthorized"
  | "guest_account"
  | "one_disabled"
  | "one_unconfigured"
  | "llm_unconfigured"
  | "usage_limit"
  | "rate_limited"
  | "busy"
  | "not_found"
  | "invalid_request"
  | "invalid_schedule"
  | "invalid_timezone"
  | "invalid_connection"
  | "connection_failed"
  | "computer_unavailable"
  | "file_unavailable"
  | "method_not_allowed"
  | "internal_error";

/** What this deployment can do; the UI shows a disabled state for the rest. */
export type OneCapabilities = {
  /** A model can be called (the Deni AI API key is set). */
  llm: boolean;
  webSearch: boolean;
  /** The sandbox computer (terminal and files) is configured. */
  computer: boolean;
};

export type OneMemory = { id: string; text: string; createdAt: string };

export type OneSchedule = {
  id: string;
  name: string;
  instructions: string;
  /** Five-field cron expression, evaluated in `timezone`. */
  cron: string;
  timezone: string;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  createdAt: string;
};

export type OneScheduleInput = {
  name: string;
  instructions: string;
  cron: string;
  timezone?: string;
  enabled?: boolean;
};

export const ONE_TASK_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type OneTaskStatus = (typeof ONE_TASK_STATUSES)[number];

/** A task that has not ended yet. */
export function isActiveOneTask(status: OneTaskStatus) {
  return status === "queued" || status === "running";
}

/** Background work: a run of a schedule. */
export type OneTask = {
  id: string;
  kind: "schedule";
  status: OneTaskStatus;
  title: string;
  scheduleId: string | null;
  /** One line on how it ended. */
  result: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type OneConnectionAuth = "none" | "secret" | "oauth";

/** A connected app (a remote MCP server). Secrets never leave the server. */
export type OneConnection = {
  id: string;
  name: string;
  url: string;
  catalogId: string | null;
  enabled: boolean;
  auth: OneConnectionAuth;
  /** False while an OAuth connection still needs the person to sign in. */
  signedIn: boolean;
  /** Tools that run without an approval card, by tool name. */
  alwaysAllow: Record<string, boolean>;
  lastError: string | null;
  createdAt: string;
};

/** Add a catalog app (`catalogId`) or a custom server (`name` and `url`). */
export type OneConnectionInput = {
  catalogId?: string;
  name?: string;
  url?: string;
  /** Bearer token of a custom server that does not use OAuth. */
  secret?: string;
};

export type OneConnectionTool = {
  name: string;
  title: string | null;
  description: string | null;
  /** The server marks it as not changing anything: it runs without approval. */
  readOnly: boolean;
};

export const ONE_CATALOG_CATEGORIES = [
  "communication",
  "productivity",
  "development",
  "data",
] as const;
export type OneCatalogCategory = (typeof ONE_CATALOG_CATEGORIES)[number];

/** An app offered for one-click connection. */
export type OneCatalogEntry = {
  id: string;
  name: string;
  url: string;
  category: OneCatalogCategory;
  /** One sentence on what One can do with it, in English and Japanese. */
  description: { en: string; ja: string };
  docsUrl: string;
  auth: OneConnectionAuth;
};

/** The account's sandbox: `off` has no sandbox, `paused` keeps its files. */
export type OneComputer = {
  status: "off" | "running" | "paused";
  /** The most recent commands, newest last. */
  commands: OneCommand[];
};

export type OneCommand = {
  at: string;
  command: string;
  exitCode: number | null;
  /** Combined output, truncated. */
  output: string;
};

export type OneFile = {
  /** Path inside the workspace, e.g. `reports/q3.md`. */
  path: string;
  name: string;
  type: "file" | "dir";
  size: number | null;
};

export type OneState = {
  capabilities: OneCapabilities;
  timezone: string;
  /** The model a turn would really use, `<model>@<effort>`. */
  mode: string;
  /** What the person asked One to always keep in mind. */
  instructions: string;
  /** One wrote in the conversation while the person was away. */
  unread: boolean;
  memories: OneMemory[];
  schedules: OneSchedule[];
  /** Recent background tasks, newest first; every active one is included. */
  tasks: OneTask[];
  computer: OneComputer;
};

/** What One attaches to a message it writes or receives. */
export type OneMessageMetadata = {
  /** Written by a schedule's background run, not in reply to the person. */
  schedule?: { id: string; name: string };
  taskId?: string;
  /** Marks where the model's context starts again ("start fresh"). */
  contextReset?: boolean;
  createdAt?: string;
};

export type OneMessage = UIMessage<OneMessageMetadata>;

/** Body of `POST chat`: the newest message only; the server holds the history. */
export type OneChatRequest = {
  messages: OneMessage[];
  /** `<model>@<effort>` for this turn; also saved as the default. */
  mode?: string;
};

/**
 * The agent's tools. A tool call arrives in a message as a part of type `tool-<name>`.
 * Tools that replace a file, run a command or delete something stop for an approval card when the person is watching and
 * are refused in background runs; `callApp` asks unless the app's tool is read-only or
 * always allowed.
 */
export const ONE_TOOLS = [
  "remember",
  "forget",
  "createSchedule",
  "listSchedules",
  "updateSchedule",
  "deleteSchedule",
  "webSearch",
  "runCommand",
  "listFiles",
  "readFile",
  "writeFile",
  "listApps",
  "callApp",
] as const;
export type OneToolName = (typeof ONE_TOOLS)[number];

/** Input of each tool, as the UI reads it from a tool part to label the step. */
export type OneToolInputs = {
  remember: { text: string };
  forget: { id: string };
  createSchedule: OneScheduleInput;
  listSchedules: Record<string, never>;
  updateSchedule: { id: string } & Partial<OneScheduleInput>;
  deleteSchedule: { id: string };
  webSearch: { query: string };
  runCommand: { command: string };
  listFiles: { path?: string };
  readFile: { path: string };
  writeFile: { path: string; content: string };
  listApps: Record<string, never>;
  /** `app` is the connection's name, `tool` the MCP tool, `explanation` what it will do. */
  callApp: { app: string; tool: string; arguments: Record<string, unknown>; explanation: string };
};
