import { createHash } from "node:crypto";
import { resolveTokenUsageWeights, type TokenUsageWeights } from "@deniai/billing";
import type { LanguageModel } from "ai";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { SandboxProvider } from "./computer";
import type { OneCapabilities } from "./contract";

/**
 * Host wiring of `@deniai/one`. Packages never import an app, so the host (the web app, or
 * a worker that only runs the scheduler) calls {@link configureOne} once at startup with
 * its database, its binding to the usage engine and its environment; every module reads
 * them through {@link oneDeps}.
 */

// oxlint-disable-next-line no-explicit-any
export type OneDatabase = PgDatabase<PgQueryResultHKT, any, any>;

export type OneLogger = Pick<Console, "error" | "warn" | "info">;

/** Configuration read from the host's environment (see {@link loadOneConfig}). */
export type OneConfig = {
  /** 32-byte AES-256-GCM key of connection secrets and OAuth tokens. */
  encryptionKey: Buffer;
  /** Deni AI API key and base URL: the upstream of every model, as in chat. */
  deniApiKey: string | null;
  deniApiBaseUrl: string | null;
  /** Token weights of the usage amount (`FLIXA_USAGE_WEIGHT_*`), the same as chat's. */
  usageWeights: TokenUsageWeights;
  exaApiKey: string | null;
  e2bApiKey: string | null;
  /** Provider cost of sandbox time, USD per hour. */
  computerUsdPerHour: number;
  /** Background tasks one process runs at a time. */
  schedulerConcurrency: number;
  /** Public origin of the web app (the default redirect origin of app sign-ins). */
  appUrl: string;
};

/** What One needs from the shared usage engine (`@deniai/billing/server`). */
export type OneUsageBinding = {
  /** The plan facts One decides with; `remaining`: pool or Max Mode credits are left. */
  getAccess(userId: string): Promise<{
    tier: "free" | "go" | "plus" | "pro";
    hasVerifiedPaymentMethod: boolean;
    remaining: boolean;
  }>;
  /**
   * Model calls spend the pool like chat's: reserve an estimate in usage units before the
   * turn (the engine's `UsageLimitError` when the pool and the Max Mode credits are spent),
   * report what is spent so far, and settle the real amount. `allowance` is what the turn
   * may spend in total (null: no limit).
   */
  reserveUsage(input: {
    userId: string;
    reservationId: string;
    amount: number;
  }): Promise<{ allowance: number | null }>;
  observeUsage(input: { userId: string; reservationId: string; amount: number }): Promise<void>;
  settleUsage(input: { userId: string; reservationId: string; amount: number }): Promise<void>;
  /** Add incurred sandbox time to the product ledger (`product_usage`, product `one`). */
  recordCost(input: { userId: string; metric: "computer"; costUsd: number }): Promise<void>;
};

export type OneDeps = {
  db: OneDatabase;
  usage: OneUsageBinding;
  config: OneConfig;
  logger?: OneLogger;
  /** Override the language model (tests); default: the catalog model on the Deni AI API. */
  languageModel?: (modelId: string) => LanguageModel;
  /** Override the sandbox provider (tests); `null` turns the computer off. */
  sandbox?: SandboxProvider | null;
};

// On `globalThis` so a dev server that reloads this module keeps the host's wiring.
const g = globalThis as typeof globalThis & { __deniOneDeps?: OneDeps };

export function configureOne(deps: OneDeps) {
  g.__deniOneDeps = deps;
}

export function isOneConfigured() {
  return Boolean(g.__deniOneDeps);
}

export function oneDeps(): OneDeps {
  const deps = g.__deniOneDeps;
  if (!deps) throw new Error("Deni One is not configured: call configureOne() first.");
  return deps;
}

export function oneConfig(): OneConfig {
  return oneDeps().config;
}

export function oneLogger(): OneLogger {
  return oneDeps().logger ?? console;
}

/**
 * The configured database. Modules import `db` and use it like a Drizzle instance; every
 * property read is forwarded to the database passed to {@link configureOne}.
 */
export const db: OneDatabase = new Proxy({} as OneDatabase, {
  get(_target, property) {
    const real = oneDeps().db as unknown as Record<PropertyKey, unknown>;
    const value = Reflect.get(real, property);
    return typeof value === "function"
      ? (value as (...args: unknown[]) => unknown).bind(real)
      : value;
  },
});

type Env = Record<string, string | undefined>;

function value(env: Env, name: string) {
  const raw = env[name]?.trim();
  return raw ? raw : null;
}

function positiveNumber(env: Env, name: string, fallback: number) {
  const raw = value(env, name);
  const parsed = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * One's key: `ONE_ENCRYPTION_KEY` (32 bytes, base64) or, when unset, a key derived from
 * the platform's `BETTER_AUTH_SECRET` so a deployment needs no extra secret.
 */
function encryptionKey(env: Env): Buffer {
  const explicit = value(env, "ONE_ENCRYPTION_KEY");
  if (explicit) {
    const key = Buffer.from(explicit, "base64");
    if (key.length !== 32) throw new Error("ONE_ENCRYPTION_KEY must decode to 32 bytes");
    return key;
  }
  const secret = value(env, "BETTER_AUTH_SECRET");
  if (!secret) throw new Error("ONE_ENCRYPTION_KEY or BETTER_AUTH_SECRET is required");
  return createHash("sha256").update(`deni-one:v1:${secret}`).digest();
}

function withoutTrailingSlashes(url: string) {
  let end = url.length;
  while (url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

/** Read One's configuration from environment variables (`process.env` of the host). */
export function loadOneConfig(env: Env): OneConfig {
  const concurrency = positiveNumber(env, "ONE_SCHEDULER_CONCURRENCY", 4);
  return {
    encryptionKey: encryptionKey(env),
    deniApiKey: value(env, "DENI_API_KEY"),
    deniApiBaseUrl: value(env, "DENI_API_BASE_URL"),
    usageWeights: resolveTokenUsageWeights(env),
    exaApiKey: value(env, "EXA_API_KEY"),
    e2bApiKey: value(env, "E2B_API_KEY"),
    computerUsdPerHour: positiveNumber(env, "ONE_COMPUTER_USD_PER_HOUR", 0.15),
    schedulerConcurrency: Math.min(Math.max(Math.floor(concurrency), 1), 16),
    appUrl: withoutTrailingSlashes(
      value(env, "BETTER_AUTH_URL") ??
        value(env, "NEXT_PUBLIC_BETTER_AUTH_URL") ??
        "http://localhost:3000",
    ),
  };
}

/** What this deployment can do; the agent is only offered tools whose capability is on. */
export function oneCapabilities(): OneCapabilities {
  const deps = oneDeps();
  return {
    llm: Boolean(deps.languageModel) || Boolean(deps.config.deniApiKey),
    webSearch: Boolean(deps.config.exaApiKey),
    computer: deps.sandbox !== undefined ? deps.sandbox !== null : Boolean(deps.config.e2bApiKey),
  };
}
