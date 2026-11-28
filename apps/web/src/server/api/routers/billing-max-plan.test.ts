import { beforeEach, expect, test, vi } from "vitest";
import { billingRouter } from "@/server/api/routers/billing";

const PERIOD_START = 1_897_408_000;
const PERIOD_END = 1_900_000_000;

const state = vi.hoisted(() => ({
  record: {} as Record<string, unknown>,
  subscription: {} as Record<string, unknown>,
  subscriptions: [] as Record<string, unknown>[],
  prices: [] as Array<{ id: string; lookup_key: string; [key: string]: unknown }>,
  update: vi.fn(),
  preview: vi.fn(),
  checkoutSessionsCreate: vi.fn(),
  schedules: { create: vi.fn(), retrieve: vi.fn(), update: vi.fn(), release: vi.fn() },
}));
vi.mock("@/db/drizzle", () => ({ db: {} }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/billing-config", () => ({ isBillingDisabled: false }));
vi.mock("@/lib/usage", () => ({ getUsageSummary: vi.fn(), hasEducationGo: async () => false }));
vi.mock("@/lib/stripe", () => ({
  stripe: {
    prices: {
      list: async (params?: { lookup_keys?: string[] }) => ({
        data: state.prices.filter((price) => params?.lookup_keys?.includes(price.lookup_key)),
      }),
    },
    subscriptions: {
      list: async () => ({ data: state.subscriptions, has_more: false }),
      retrieve: async () => state.subscription,
      update: state.update,
    },
    invoices: { createPreview: state.preview },
    checkout: { sessions: { create: state.checkoutSessionsCreate, retrieve: vi.fn() } },
    subscriptionSchedules: state.schedules,
  },
}));

function database() {
  const save = (updates: Record<string, unknown>) => {
    Object.assign(state.record, updates);
    return [state.record];
  };
  return {
    select: () => ({
      from: () => ({
        where: () => {
          const result = Promise.resolve([state.record]);
          return Object.assign(result, { limit: () => result });
        },
      }),
    }),
    insert: () => ({
      values: (updates: Record<string, unknown>) => ({
        onConflictDoUpdate: () => ({ returning: async () => save(updates) }),
      }),
    }),
    update: () => ({
      set: (updates: Record<string, unknown>) => ({
        where: () => Object.assign(Promise.resolve(), { returning: async () => save(updates) }),
      }),
    }),
  };
}
const caller = () =>
  billingRouter.createCaller({
    db: database(),
    session: { session: { userId: "user" }, user: { isAnonymous: false, emailVerified: true } },
    userId: "user",
    country: "JP",
  } as never);

const monthly = { interval: "month", interval_count: 1 };
const maxPrice = { id: "max-price", lookup_key: "max_flex_monthly", recurring: monthly };
const proPrice = { id: "pro-price", lookup_key: "pro_monthly", recurring: monthly };
const yearly = { interval: "year", interval_count: 1 };
const plusYearlyPrice = { id: "plus-yearly-price", lookup_key: "plus_yearly", recurring: yearly };
const proYearlyPrice = { id: "pro-yearly-price", lookup_key: "pro_yearly", recurring: yearly };

/** Put the account on a plan: the billing row and the Stripe subscription behind it. */
function subscribe(price: typeof maxPrice, planId: string, quantity: number) {
  Object.assign(state.record, { stripeSubscriptionId: "sub", planId, planQuantity: quantity });
  state.subscription = {
    id: "sub",
    customer: "customer",
    status: "active",
    metadata: { planId },
    items: {
      data: [
        {
          id: "item",
          quantity,
          current_period_start: PERIOD_START,
          current_period_end: PERIOD_END,
          price,
        },
      ],
    },
  };
  state.subscriptions = [state.subscription];
}

/** The schedule Stripe makes from the subscription: one phase until the period ends. */
function scheduleOf(price: string, quantity: number) {
  return {
    id: "schedule",
    current_phase: { start_date: PERIOD_START, end_date: PERIOD_END },
    phases: [
      {
        start_date: PERIOD_START,
        end_date: PERIOD_END,
        items: [{ price, quantity }],
        discounts: [],
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.prices = [
    { ...maxPrice, currency: "jpy", unit_amount: 100 },
    { ...proPrice, currency: "jpy", unit_amount: 800 },
    { ...plusYearlyPrice, currency: "jpy", unit_amount: 4000 },
    { ...proYearlyPrice, currency: "jpy", unit_amount: 7500 },
  ];
  state.record = {
    id: "row",
    userId: "user",
    stripeCustomerId: "customer",
    stripeSubscriptionId: null,
    planId: null,
    planQuantity: null,
    priceId: null,
    status: "inactive",
    mode: "subscription",
    cancelAt: null,
    currentPeriodEnd: null,
    checkoutSessionId: null,
    firstPaidAt: new Date(),
  };
  state.subscriptions = [];
  state.schedules.update.mockResolvedValue({});
  state.schedules.release.mockResolvedValue({});
  state.checkoutSessionsCreate.mockResolvedValue({ id: "cs_1", client_secret: "secret" });
  state.update.mockImplementation(
    async (_id: string, params: { items: { quantity: number }[] }) => ({
      id: "sub",
      status: "active",
      cancel_at_period_end: false,
      items: {
        data: [{ id: "item", quantity: params.items[0].quantity, current_period_end: PERIOD_END }],
      },
    }),
  );
});

test("Max is bought at the chosen amount", async () => {
  await caller().createCheckoutSession({ planId: "max_flex_monthly", quantity: 15 });
  expect(state.checkoutSessionsCreate).toHaveBeenCalledWith(
    expect.objectContaining({
      line_items: [{ price: "max-price", quantity: 15 }],
      metadata: expect.objectContaining({ planId: "max_flex_monthly", quantity: "15" }),
    }),
    expect.anything(),
  );
});

test("Max cannot be bought without an amount it is sold at", async () => {
  await expect(caller().createCheckoutSession({ planId: "max_flex_monthly" })).rejects.toThrow(
    "Choose an amount for Max.",
  );
  await expect(
    caller().createCheckoutSession({ planId: "max_flex_monthly", quantity: 11 }),
  ).rejects.toThrow();
  await expect(
    caller().createCheckoutSession({ planId: "max_flex_monthly", quantity: 31 }),
  ).rejects.toThrow();
  expect(state.checkoutSessionsCreate).not.toHaveBeenCalled();
});

test("the other plans are always bought as one unit", async () => {
  await caller().createCheckoutSession({ planId: "pro_monthly", quantity: 20 });
  expect(state.checkoutSessionsCreate).toHaveBeenCalledWith(
    expect.objectContaining({ line_items: [{ price: "pro-price", quantity: 1 }] }),
    expect.anything(),
  );
});

test("a higher amount on Max is charged in full for the period and keeps the billing cycle", async () => {
  subscribe(maxPrice, "max_flex_monthly", 12);
  const result = await caller().changePlan({ planId: "max_flex_monthly", quantity: 20 });

  expect(state.update).toHaveBeenCalledWith("sub", {
    items: [{ id: "item", price: "max-price", quantity: 20 }],
    metadata: { userId: "user", planId: "max_flex_monthly" },
    proration_behavior: "always_invoice",
    // Dated at the start of the period: the whole difference, whatever the day.
    proration_date: PERIOD_START,
    payment_behavior: "error_if_incomplete",
  });
  expect(result).toMatchObject({ planQuantity: 20, pendingPlanChange: null });
  expect(state.record.planQuantity).toBe(20);
});

test("a higher amount that is not paid for changes nothing", async () => {
  subscribe(maxPrice, "max_flex_monthly", 12);
  state.update.mockRejectedValue(new Error("Payment incomplete"));
  await expect(caller().changePlan({ planId: "max_flex_monthly", quantity: 30 })).rejects.toThrow(
    "Payment incomplete",
  );
  expect(state.record.planQuantity).toBe(12);
});

test("a lower amount on Max waits for the end of the paid period", async () => {
  subscribe(maxPrice, "max_flex_monthly", 20);
  state.schedules.create.mockResolvedValue(scheduleOf("max-price", 20));
  const result = await caller().changePlan({ planId: "max_flex_monthly", quantity: 12 });

  expect(state.update).not.toHaveBeenCalled();
  expect(state.schedules.update).toHaveBeenCalledWith(
    "schedule",
    expect.objectContaining({
      metadata: { pendingPlanId: "max_flex_monthly", pendingPlanQuantity: "12" },
      phases: [
        expect.objectContaining({ items: [{ price: "max-price", quantity: 20 }] }),
        expect.objectContaining({ items: [{ price: "max-price", quantity: 12 }] }),
      ],
    }),
  );
  expect(result).toMatchObject({
    planQuantity: 20,
    pendingPlanChange: { planId: "max_flex_monthly", quantity: 12 },
  });
});

test("leaving Max for Pro at the end of the period does not carry the amount over as a quantity", async () => {
  subscribe(maxPrice, "max_flex_monthly", 25);
  state.schedules.create.mockResolvedValue(scheduleOf("max-price", 25));
  const result = await caller().changePlan({ planId: "pro_monthly" });

  expect(state.schedules.update).toHaveBeenCalledWith(
    "schedule",
    expect.objectContaining({
      metadata: { pendingPlanId: "pro_monthly" },
      phases: [
        expect.objectContaining({ items: [{ price: "max-price", quantity: 25 }] }),
        expect.objectContaining({ items: [{ price: "pro-price", quantity: 1 }] }),
      ],
    }),
  );
  expect(result.pendingPlanChange).toMatchObject({ planId: "pro_monthly" });
});

test("moving up to Max from a monthly plan keeps the billing cycle and the usage", async () => {
  subscribe(proPrice, "pro_monthly", 1);
  const result = await caller().changePlan({ planId: "max_flex_monthly", quantity: 14 });

  expect(state.update).toHaveBeenCalledWith("sub", {
    items: [{ id: "item", price: "max-price", quantity: 14 }],
    metadata: { userId: "user", planId: "max_flex_monthly" },
    proration_behavior: "always_invoice",
    // The whole difference between the two plans for the period.
    proration_date: PERIOD_START,
    payment_behavior: "error_if_incomplete",
  });
  expect(result).toMatchObject({ planId: "max_flex_monthly", planQuantity: 14 });
  // The renewal date, and so the usage period, did not move.
  expect(state.record.currentPeriodEnd).toEqual(new Date(PERIOD_END * 1000));
});

test("a yearly plan moved up to a yearly plan pays the difference for the time left", async () => {
  subscribe(plusYearlyPrice, "plus_yearly", 1);
  await caller().changePlan({ planId: "pro_yearly" });

  expect(state.update).toHaveBeenCalledWith("sub", {
    items: [{ id: "item", price: "pro-yearly-price", quantity: 1 }],
    metadata: { userId: "user", planId: "pro_yearly" },
    proration_behavior: "always_invoice",
    payment_behavior: "error_if_incomplete",
  });
});

test("an upgrade that changes the billing interval starts a new billing cycle", async () => {
  subscribe(proPrice, "pro_monthly", 1);
  await caller().changePlan({ planId: "pro_yearly" });
  expect(state.update).toHaveBeenLastCalledWith(
    "sub",
    expect.objectContaining({
      billing_cycle_anchor: { type: "now" },
      proration_behavior: "always_invoice",
    }),
  );
  expect(state.update.mock.calls[0][1]).not.toHaveProperty("proration_date");

  // A yearly plan to Max (monthly) changes the interval too.
  subscribe(plusYearlyPrice, "plus_yearly", 1);
  await caller().changePlan({ planId: "max_flex_monthly", quantity: 12 });
  expect(state.update).toHaveBeenLastCalledWith(
    "sub",
    expect.objectContaining({
      items: [{ id: "item", price: "max-price", quantity: 12 }],
      billing_cycle_anchor: { type: "now" },
    }),
  );
});

test("the estimate of a higher amount previews the charge changePlan makes", async () => {
  subscribe(maxPrice, "max_flex_monthly", 12);
  state.preview.mockResolvedValue({ amount_due: 800, currency: "jpy" });
  const estimate = await caller().estimatePlanChange({ planId: "max_flex_monthly", quantity: 20 });

  expect(state.preview).toHaveBeenCalledWith(
    expect.objectContaining({
      subscription_details: {
        items: [{ id: "item", price: "max-price", quantity: 20 }],
        proration_behavior: "always_invoice",
        proration_date: PERIOD_START,
      },
    }),
  );
  expect(estimate).toMatchObject({
    kind: "upgrade",
    billing: "period_difference",
    amountDue: 800,
  });
});

test("the estimate of a lower or equal amount charges nothing", async () => {
  subscribe(maxPrice, "max_flex_monthly", 20);
  await expect(
    caller().estimatePlanChange({ planId: "max_flex_monthly", quantity: 15 }),
  ).resolves.toMatchObject({ kind: "downgrade", amountDue: 0, effectiveAt: expect.any(Date) });
  await expect(
    caller().estimatePlanChange({ planId: "max_flex_monthly", quantity: 20 }),
  ).resolves.toMatchObject({ kind: "none", amountDue: 0 });
  expect(state.preview).not.toHaveBeenCalled();
});

test("Max is listed with its unit price and range, and left out until its price exists", async () => {
  state.prices.push(
    ...["go_monthly", "plus_monthly"].map((key) => ({
      id: key,
      lookup_key: key,
      currency: "jpy",
      unit_amount: 500,
      recurring: monthly,
    })),
  );
  const { plans } = await caller().plans();
  expect(plans.find((plan) => plan.id === "max_flex_monthly")).toMatchObject({
    amount: 100,
    currency: "jpy",
    quantity: { min: 12, max: 30 },
  });
  expect(plans.find((plan) => plan.id === "pro_monthly")?.quantity).toBeNull();

  state.prices = state.prices.filter((price) => price.lookup_key !== "max_flex_monthly");
  const withoutMax = await caller().plans();
  expect(withoutMax.plans.map((plan) => plan.id)).toEqual([
    "go_monthly",
    "plus_monthly",
    "plus_yearly",
    "pro_monthly",
    "pro_yearly",
  ]);
});
