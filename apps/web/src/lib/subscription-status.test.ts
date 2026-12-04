import { expect, test } from "vitest";

import { resolveSubscriptionCancelAt, resolveSubscriptionStatus } from "./subscription-status";

test("an ended subscription has no cancellation ahead", () => {
  expect(resolveSubscriptionCancelAt({ status: "canceled", cancel_at: 1_900_000_000 })).toBeNull();
  expect(resolveSubscriptionCancelAt({ status: "active", cancel_at: 1_900_000_000 })).toBe(
    1_900_000_000,
  );
  expect(resolveSubscriptionCancelAt({ status: "active", cancel_at: null })).toBeNull();
});

test("an ended subscription is inactive, not a canceled grace period", () => {
  expect(
    resolveSubscriptionStatus({ status: "canceled", cancel_at_period_end: false, cancel_at: null }),
  ).toBe("inactive");
});

test("a subscription set to end keeps `canceled` until the period ends", () => {
  expect(
    resolveSubscriptionStatus({ status: "active", cancel_at_period_end: true, cancel_at: null }),
  ).toBe("canceled");
  expect(
    resolveSubscriptionStatus({
      status: "active",
      cancel_at_period_end: false,
      cancel_at: 1_900_000_000,
    }),
  ).toBe("canceled");
});

test("other statuses pass through", () => {
  expect(
    resolveSubscriptionStatus({ status: "past_due", cancel_at_period_end: false, cancel_at: null }),
  ).toBe("past_due");
});
