import { beforeEach, expect, test, vi } from "vitest";
import { billingRouter } from "@/server/api/routers/billing";

const stripeCalls = vi.hoisted(() => ({
  search: vi.fn(),
  create: vi.fn(),
  list: vi.fn(async () => ({ data: [] })),
}));
vi.mock("@/db/drizzle", () => ({ db: {} }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/billing-config", () => ({ isBillingDisabled: false }));
vi.mock("@/lib/stripe", () => ({
  stripe: {
    customers: { search: stripeCalls.search, create: stripeCalls.create },
    subscriptions: { list: stripeCalls.list },
  },
}));

type Row = Record<string, unknown>;

/** A database whose personal billing lookup returns `personal` and whose team lookup is empty. */
function context(personal: Row[]) {
  const rows = (result: Row[]) => {
    const promise = Promise.resolve(result);
    return Object.assign(promise, { limit: () => promise });
  };
  const db = {
    insert: vi.fn(),
    select: () => ({
      from: () => ({
        where: () => rows(personal),
        innerJoin: () => ({ where: () => rows([]) }),
      }),
    }),
  };
  return {
    db,
    ctx: {
      db,
      session: { session: { userId: "user" }, user: { isAnonymous: false, emailVerified: true } },
      userId: "user",
    } as never,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

test("reading the status of an account without a billing row creates nothing", async () => {
  const { db, ctx } = context([]);
  await expect(billingRouter.createCaller(ctx).status()).resolves.toMatchObject({
    planId: null,
    status: "inactive",
    stripeCustomerId: null,
    isTeamPlan: false,
    pendingPlanChange: null,
  });
  expect(stripeCalls.search).not.toHaveBeenCalled();
  expect(stripeCalls.create).not.toHaveBeenCalled();
  expect(stripeCalls.list).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
});

test("an existing billing row is still synced with Stripe", async () => {
  const { ctx } = context([
    { userId: "user", organizationId: null, stripeCustomerId: "customer", status: "inactive" },
  ]);
  await expect(billingRouter.createCaller(ctx).status()).resolves.toMatchObject({
    status: "inactive",
    stripeCustomerId: "customer",
  });
  expect(stripeCalls.list).toHaveBeenCalled();
  expect(stripeCalls.create).not.toHaveBeenCalled();
});
