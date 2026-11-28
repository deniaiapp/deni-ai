import { expect, test, vi } from "vitest";
import type { Context } from "../trpc";

/** Refusing the sale must not reach Stripe or the database. */
const untouchable = (name: string) =>
  new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`${name}.${String(property)} used by a refused credit purchase`);
      },
    },
  );

vi.mock("@/db/drizzle", () => ({ db: untouchable("db") }));
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/billing-config", () => ({ isBillingDisabled: false }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/stripe", () => ({ stripe: untouchable("stripe") }));

const { billingRouter } = await import("./billing");
const { organizationRouter } = await import("./organization");

const ctx = {
  db: untouchable("ctx.db") as Context["db"],
  session: { session: { userId: "user-1" }, user: { id: "user-1" } } as Context["session"],
};

const salesEnded = { code: "BAD_REQUEST", message: "Max Mode credits are no longer sold." };

test("a personal Max Mode credit checkout is refused", async () => {
  await expect(
    billingRouter.createCaller(ctx).createMaxModeCreditCheckout({ credits: 10 }),
  ).rejects.toMatchObject(salesEnded);
});

test("a team Max Mode credit checkout is refused", async () => {
  await expect(
    organizationRouter
      .createCaller(ctx)
      .createTeamMaxModeCreditCheckout({ organizationId: "org", credits: 10 }),
  ).rejects.toMatchObject(salesEnded);
});
