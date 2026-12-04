import { expect, test } from "vitest";

import { isLiveBillingStatus } from "./billing-utils";

const future = new Date(Date.now() + 86_400_000);
const past = new Date(Date.now() - 86_400_000);

test("a running subscription is live, including one whose payment is overdue", () => {
  expect(isLiveBillingStatus("active", future)).toBe(true);
  expect(isLiveBillingStatus("trialing", null)).toBe(true);
  expect(isLiveBillingStatus("past_due", past)).toBe(true);
});

test("a subscription set to cancel is live until its paid period ends", () => {
  expect(isLiveBillingStatus("canceled", future)).toBe(true);
  expect(isLiveBillingStatus("canceled", past)).toBe(false);
  expect(isLiveBillingStatus("canceled", null)).toBe(false);
});

test("an ended subscription is not live, whatever the row still carries", () => {
  expect(isLiveBillingStatus("inactive", future)).toBe(false);
  expect(isLiveBillingStatus(null, future)).toBe(false);
  expect(isLiveBillingStatus(undefined, undefined)).toBe(false);
});
