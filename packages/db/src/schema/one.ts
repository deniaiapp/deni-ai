import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

/**
 * Deni One (`/one/*`, `@deniai/one`): one always-on personal agent per account. Every
 * table is keyed by the Deni AI `user.id` and removed with the account. An account has
 * exactly one agent and one conversation, so there are no agent or thread ids: the
 * `user_id` is the key. Nothing here references chat or the retired `run_*` tables.
 * JSON columns are typed loosely; `@deniai/one` maps them to its own types.
 */

type Json = Record<string, unknown>;

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const userId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

/** The account's agent: preferences, the rolling summary of old history and the computer. */
export const oneAgents = pgTable("one_agents", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** IANA time zone new schedules default to. */
  timezone: text("timezone").notNull().default("UTC"),
  /** The chat catalog model and reasoning effort, `<model>@<effort>`; null: the default. */
  mode: text("mode"),
  /** What the person wants One to keep in mind in every task (their own words). */
  instructions: text("instructions").notNull().default(""),
  /** Summary of the messages up to `throughSeq`, which are no longer sent to the model. */
  summary: jsonb("summary").$type<{ throughSeq: number; text: string; updatedAt: string }>(),
  /** Messages with `seq` at or below this are hidden from the model ("start fresh"). */
  contextFromSeq: bigint("context_from_seq", { mode: "number" }).notNull().default(0),
  /** One wrote in the conversation while the person was away. */
  unread: boolean("unread").notNull().default(false),
  /** The account's sandbox (provider id, state, billed time); null until first used. */
  computer: jsonb("computer").$type<Json>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The conversation: one row per AI SDK `UIMessage`, ordered by `seq`. */
export const oneMessages = pgTable(
  "one_messages",
  {
    userId: userId(),
    id: text("id").notNull(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    role: text("role", { enum: ["system", "user", "assistant"] }).notNull(),
    parts: jsonb("parts").$type<Json[]>().notNull(),
    metadata: jsonb("metadata").$type<Json>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("one_messages_user_seq_idx").on(table.userId, table.seq),
  ],
);

/** What One has learned about the person; sent with every task. */
export const oneMemories = pgTable(
  "one_memories",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("one_memories_user_idx").on(table.userId, table.createdAt)],
);

/** Work One does on its own: the scheduler queues a task when `next_run_at` passes. */
export const oneSchedules = pgTable(
  "one_schedules",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    name: text("name").notNull(),
    instructions: text("instructions").notNull(),
    /** Five-field cron expression, evaluated in `timezone`. */
    cron: text("cron").notNull(),
    timezone: text("timezone").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Bumped on every edit so a task queued for an older version is skipped. */
    revision: integer("revision").notNull().default(0),
    /** Language of the person who last saved it; background runs write in it. */
    locale: text("locale").notNull().default("en"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("one_schedules_user_idx").on(table.userId, table.createdAt),
    index("one_schedules_due_idx")
      .on(table.nextRunAt)
      .where(sql`${table.enabled} AND ${table.nextRunAt} IS NOT NULL`),
  ],
);

/**
 * Background work (a database-backed queue). A worker claims `queued` rows with
 * `FOR UPDATE SKIP LOCKED` and holds a lease renewed by heartbeats. A lease that expires
 * mid-run marks the task `interrupted` (it may have had side effects) instead of
 * replaying it. Conversation turns the person is watching are not tasks.
 */
export const oneTasks = pgTable(
  "one_tasks",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    kind: text("kind", { enum: ["schedule"] }).notNull(),
    status: text("status", {
      enum: ["queued", "running", "completed", "failed", "cancelled", "interrupted"],
    }).notNull(),
    /** Shown in the activity list (the schedule's name). */
    title: text("title").notNull(),
    scheduleId: text("schedule_id"),
    /** What to run: the schedule's instructions, revision and locale at queue time. */
    input: jsonb("input").$type<Json>().notNull(),
    /** One line on how it ended, for the activity list. */
    result: text("result"),
    error: text("error"),
    /** One task per schedule slot: `<schedule id>:<slot time>`. */
    idempotencyKey: text("idempotency_key").notNull(),
    /** Worker that holds the lease (`<host>:<pid>:<random>`). */
    lockedBy: text("locked_by"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("one_tasks_user_idempotency_uidx").on(table.userId, table.idempotencyKey),
    index("one_tasks_claim_idx")
      .on(table.createdAt)
      .where(sql`${table.status} = 'queued'`),
    index("one_tasks_lease_idx")
      .on(table.leaseExpiresAt)
      .where(sql`${table.status} = 'running'`),
    index("one_tasks_user_created_idx").on(table.userId, table.createdAt),
  ],
);

/** Connected apps: remote MCP servers. `secret` and `oauth` are encrypted (`enc:v1:`). */
export const oneConnections = pgTable(
  "one_connections",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    /** Connector catalog entry, or null for a custom server. */
    catalogId: text("catalog_id"),
    /** Bearer token of a server that does not use OAuth. */
    secret: text("secret"),
    /** OAuth client registration and tokens, as encrypted JSON. */
    oauth: text("oauth"),
    enabled: boolean("enabled").notNull().default(true),
    /** Tools that run without an approval card, by tool name. */
    alwaysAllow: jsonb("always_allow")
      .$type<Record<string, boolean>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("one_connections_user_name_uidx").on(table.userId, table.name),
    index("one_connections_user_idx").on(table.userId, table.createdAt),
  ],
);

/** In-flight OAuth sign-ins of a connection: the PKCE verifier, looked up by `state`. */
export const oneOauthStates = pgTable(
  "one_oauth_states",
  {
    state: text("state").primaryKey(),
    userId: userId(),
    connectionId: text("connection_id").notNull(),
    /** PKCE verifier and the endpoints discovered for this sign-in, encrypted. */
    payload: text("payload").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("one_oauth_states_expires_idx").on(table.expiresAt)],
);
