import { z } from "zod";

export const planTierSchema = z.enum(["free", "go", "plus", "pro"]);
export type PlanTier = z.infer<typeof planTierSchema>;

/** The plan and the shared usage pool; also the whole body of `GET /api/client/v1/usage`. */
export const planSchema = z.object({
  tier: planTierSchema,
  hasVerifiedPaymentMethod: z.boolean(),
  /** Usage beyond the pool is billed instead of refused (Max Mode). */
  maxMode: z.boolean(),
  /** Unspent credits could carry on past the pool: Max Mode can be turned on (on the web). */
  maxModeAvailable: z.boolean(),
  /** The free allowance is reduced until a payment method is verified. */
  signupLimited: z.boolean(),
  /** The shared usage pool; null for accounts without one. */
  pool: z
    .object({
      limit: z.number(),
      used: z.object({
        chat: z.number(),
        flixa: z.number(),
        run: z.number(),
        one: z.number(),
      }),
      /** ISO 8601. */
      periodEnd: z.string(),
    })
    .nullable(),
});
export type PlanSummary = z.infer<typeof planSchema>;

/**
 * `GET /api/client/v1/bootstrap`: everything the client needs after sign-in
 * and on every launch, in one request.
 */
export const bootstrapResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    image: z.string().nullable(),
  }),
  plan: planSchema,
  /** Features this deployment has configured. */
  features: z.object({
    webSearch: z.boolean(),
    memory: z.boolean(),
    billing: z.boolean(),
    /** Run mode (`/api/client/v1/run/*`). */
    run: z.boolean(),
    /** Run is open for reading only: everything but reads and workspace downloads gets 403 `run_read_only`. */
    runReadOnly: z.boolean(),
  }),
  preferences: z.object({
    /** The account's default model for new chats; null until one is picked. */
    preferredModel: z.string().nullable(),
  }),
  client: z.object({
    /** Oldest client version the server accepts; null when any version is accepted. */
    minVersion: z.string().nullable(),
    /** True when the requesting client is older than `minVersion`. */
    updateRequired: z.boolean(),
  }),
  /** Web pages the client opens in the system browser instead of rendering itself. */
  links: z.object({
    web: z.string(),
    settings: z.string(),
    billing: z.string(),
  }),
});
export type BootstrapResponse = z.infer<typeof bootstrapResponseSchema>;
