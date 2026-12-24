import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";
import { parseTwoFactorDeadline } from "@/lib/two-factor-policy";

export const env = createEnv({
  /**
   * Docker/Dokploy often inject unset optionals as "" rather than omitting them.
   * Treat empty strings as undefined so `.optional()` / `.url().optional()` work.
   */
  emptyStringAsUndefined: true,
  server: {
    DATABASE_URL: z.url(),
    // Used for HMACs and key derivation, so any length works; `pnpx auth secret`
    // prints 64 hex characters.
    BETTER_AUTH_SECRET: z.string().min(32),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    CRON_SECRET: z.string().min(32).optional(),
    /**
     * Customer Portal configuration (`bpc_...`) used for billing portal sessions.
     * Create it with `pnpm run tools:stripe-portal`. When unset, Stripe's default
     * portal configuration applies and must have subscription updates disabled.
     */
    STRIPE_PORTAL_CONFIGURATION_ID: z.string().min(1).optional(),
    /** Operator emails (reset-credit grants, dispute alerts). */
    ADMIN_EMAILS: z.string().min(1).optional(),
    /**
     * Operator email domains (e.g. `deniai.app`): verified accounts on them may
     * sign up and grant reset credits, like `ADMIN_EMAILS`.
     */
    ADMIN_EMAIL_DOMAINS: z.string().min(1).optional(),
    /**
     * From this ISO date or date-time, password accounts without Google or
     * GitHub linked must turn on two-factor authentication (src/lib/two-factor-policy.ts).
     * Before it they only see a reminder; unset keeps the reminder forever.
     */
    PASSWORD_2FA_REQUIRED_FROM: z
      .string()
      .refine((value) => parseTwoFactorDeadline(value) !== null, "Use an ISO date, e.g. 2027-01-15")
      .optional(),
    /**
     * OpenAI-compatible Deni AI API: the upstream of every model (chat, Run, titles,
     * memory, ad review). Without the key no model is available; the base URL has a default.
     */
    DENI_API_KEY: z.string().min(1).optional(),
    DENI_API_BASE_URL: z.url().default("https://api.deniai.app/v1"),
    // Optional strings preserve parseFloat prefix parsing and fallback defaults
    // in token-weighting.ts; invalid/negative/non-finite values use defaults.
    FLIXA_USAGE_WEIGHT_INPUT: z.string().optional(),
    FLIXA_USAGE_WEIGHT_CACHE_READ: z.string().optional(),
    FLIXA_USAGE_WEIGHT_CACHE_WRITE: z.string().optional(),
    FLIXA_USAGE_WEIGHT_OUTPUT: z.string().optional(),
    EXA_API_KEY: z.string().min(1).optional(),
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    /**
     * Cloudflare Email Sending (optional). Both account id and API token are
     * required to enable transactional email (magic link, verification, etc.).
     * Token needs Email Sending: Edit permission.
     */
    CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
    CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
    UPSTASH_REDIS_REST_URL: z.url().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
    /**
     * Cloudflare R2 attachment storage (optional; without it attachments fall
     * back to inline base64 URLs). All four are required to enable it. The API
     * token needs Object Read & Write on the bucket.
     */
    R2_ACCOUNT_ID: z
      .string()
      .regex(/^[a-z0-9]+$/i, "R2_ACCOUNT_ID must be a Cloudflare account id")
      .optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    R2_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "R2_BUCKET must be an R2 bucket name")
      .optional(),
    /**
     * Client IP resolution behind proxies (see `src/lib/client-ip.ts` and SETUP.md).
     * CLIENT_IP_HEADER: single-value header set by the trusted edge (e.g.
     * cf-connecting-ip); takes precedence. TRUSTED_PROXY_HOPS: number of trusted
     * proxies appending to X-Forwarded-For. Neither: first X-Forwarded-For entry
     * (spoofable unless the edge overwrites it).
     */
    CLIENT_IP_HEADER: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9!#$%&'*+.^_`|~-]+$/, "CLIENT_IP_HEADER must be a header name")
      .optional(),
    TRUSTED_PROXY_HOPS: z
      .string()
      .trim()
      .regex(/^[1-9]\d*$/, "TRUSTED_PROXY_HOPS must be a positive integer")
      .transform(Number)
      .optional(),
    /**
     * Deni Run (Run mode, `/run`). All optional: without a provider the matching
     * feature shows a disabled state. `@deniai/run` reads them through
     * `loadRunConfig(process.env)` (see `src/lib/run/runtime.server.ts`).
     * RUN_ENCRYPTION_KEY (32 bytes, base64) encrypts MCP credentials; unset, a key is
     * derived from BETTER_AUTH_SECRET.
     */
    RUN_ENCRYPTION_KEY: z.string().min(1).optional(),
    E2B_API_KEY: z.string().min(1).optional(),
    STEEL_API_KEY: z.string().min(1).optional(),
    STEEL_BASE_URL: z.url().optional(),
    RUN_S3_ENDPOINT: z.url().optional(),
    RUN_S3_REGION: z.string().min(1).optional(),
    RUN_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    RUN_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    RUN_S3_BUCKET: z.string().min(1).optional(),
    RUN_BROWSER_USD_PER_HOUR: z.string().optional(),
    RUN_COMPUTER_USD_PER_HOUR: z.string().optional(),
    /**
     * `true` runs Run's job scheduler inside the web server, started at boot, instead of
     * the `@deniai/run-worker` service (one web instance only; src/lib/run/in-process.server.ts).
     */
    RUN_SCHEDULER_IN_PROCESS: z.enum(["true", "false"]).optional(),
    /** With the in-process scheduler, `true` also runs the Discord bot here (needs DISCORD_BOT_TOKEN). */
    RUN_DISCORD_ENABLED: z.stringbool().default(false),
    /** How long a shutdown waits for running Run jobs, in ms (default 8000). */
    RUN_SHUTDOWN_TIMEOUT_MS: z.string().regex(/^\d+$/).optional(),
    RUN_SCHEDULER_CONCURRENCY: z.string().optional(),
    SLACK_MCP_CLIENT_ID: z.string().min(1).optional(),
    SLACK_MCP_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * The Run Discord bot's token: the web app runs the bot with RUN_SCHEDULER_IN_PROCESS and
     * RUN_DISCORD_ENABLED; otherwise only the worker that runs it needs this.
     */
    DISCORD_BOT_TOKEN: z.string().min(1).optional(),
    DISCORD_INVITE_URL: z.url().optional(),
    /**
     * `false` turns `/api/cron/*` into no-ops and keeps the in-process jobs that
     * write the shared database (usage recovery, storage and guest cleanup) from
     * starting. For a deployment that shares its database with one that already
     * runs them (the v8 beta next to v7).
     */
    CRON_ENABLED: z.stringbool().default(true),
    /**
     * `false` answers `/api/stripe/webhook` with 503 without reading the event,
     * for a deployment whose Stripe events another deployment processes.
     */
    STRIPE_WEBHOOK_ENABLED: z.stringbool().default(true),
    /**
     * `false` turns Run mode off: the sidebar hides the chat / Run switch, `/run/*`
     * pages redirect to `/chat`, `/api/run/*` answers 404 `run_disabled` and the
     * in-process scheduler never starts. Run's data stays in the database.
     */
    RUN_ENABLED: z.stringbool().default(true),
    /**
     * `true` keeps Run mode open for reading only, ahead of switching it off:
     * `/api/run/*` answers 403 `run_read_only` to everything but reads and
     * workspace downloads, the composer is disabled, Run pages show the
     * end-of-service notice and the in-process scheduler and Discord bot never
     * start. Data stays as it is.
     */
    RUN_READ_ONLY: z.stringbool().default(false),
    /**
     * Deni One (`/one/*`, `/api/one/*`, `@deniai/one`): the always-on personal agent. Off
     * by default; while off, its pages redirect to `/chat` and its API answers 404
     * `one_disabled`.
     */
    ONE_ENABLED: z.stringbool().default(false),
    /**
     * Whether this web process runs One's scheduler (due schedules, background tasks).
     * `false` leaves that to another deployment on the same database.
     */
    ONE_SCHEDULER_ENABLED: z.stringbool().default(true),
    /** 32 bytes, base64: encrypts connected apps' tokens. Unset: derived from BETTER_AUTH_SECRET. */
    ONE_ENCRYPTION_KEY: z.string().min(1).optional(),
    /** Sandbox time charged to the shared pool, USD per hour (default 0.15). */
    ONE_COMPUTER_USD_PER_HOUR: z.string().min(1).optional(),
    /** Background tasks one process runs at a time (default 4, max 16). */
    ONE_SCHEDULER_CONCURRENCY: z.string().min(1).optional(),
    /**
     * Oldest Deni AI Desktop version the native client API (`/api/client/v1`)
     * accepts, as a semantic version. Older clients get 426
     * `client_update_required` (bootstrap still answers, with
     * `client.updateRequired: true`). Unset: every version is accepted.
     */
    DESKTOP_MIN_CLIENT_VERSION: z
      .string()
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
      .optional(),
    /**
     * WebAuthn relying party ID for passkeys. Unset: the host of the auth URL
     * (deniai.app in production). beta.deniai.app sets `deniai.app` so passkeys
     * registered on deniai.app keep working there.
     */
    PASSKEY_RP_ID: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.-]+$/, "PASSKEY_RP_ID must be a domain, e.g. deniai.app")
      .optional(),
  },
  client: {
    /**
     * Public app origin (OAuth callbacks, emails).
     * Must be the real public URL (e.g. https://deniai.app) — never the Docker
     * bind address (0.0.0.0) or an internal container hostname.
     */
    NEXT_PUBLIC_BETTER_AUTH_URL: z.url().refine((value) => {
      try {
        const host = new URL(value).hostname;
        return host !== "0.0.0.0" && host !== "::" && host !== "[::]";
      } catch {
        return false;
      }
    }, "NEXT_PUBLIC_BETTER_AUTH_URL must be a public origin (not 0.0.0.0)"),
    NEXT_PUBLIC_BILLING_DISABLED: z.string().min(1).optional(),
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().min(1).optional(),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1).optional(),
    NEXT_PUBLIC_SENTRY_DSN: z.string().min(1).optional(),
  },
  clientPrefix: "NEXT_PUBLIC_",
  runtimeEnv: process.env,
});
