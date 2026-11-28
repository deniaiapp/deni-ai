import type { IndividualPlanId } from "./plans";

/**
 * The Max plan: the subscriber chooses what to pay each month and the pool follows it.
 *
 * It is one Stripe price (lookup key {@link MAX_PLAN_ID}) of ¥100 per unit, and the
 * amount is the quantity of the subscription item: 12 (¥1,200) to 30 (¥3,000). The
 * quantity is stored in `billing.plan_quantity`. Max is monthly and personal only,
 * and its limits other than the pool are those of Pro.
 *
 * (`max_monthly` and `max_yearly` were plans of an earlier line-up and stay unknown.)
 */
export const MAX_PLAN_ID = "max_flex_monthly" satisfies IndividualPlanId;

/** What one unit of quantity costs in yen; the charged amount comes from the Stripe price. */
export const MAX_PLAN_UNIT_JPY = 100;

export const MAX_PLAN_MIN_QUANTITY = 12;
export const MAX_PLAN_MAX_QUANTITY = 30;

/** Up to this quantity (¥2,000) a unit adds $10 of pool; past it, $5. */
const MAX_PLAN_FULL_RATE_QUANTITY = 20;
const MAX_PLAN_BASE_POOL_USD = 200;
const MAX_PLAN_FULL_RATE_USD = 10;
const MAX_PLAN_REDUCED_RATE_USD = 5;

/** Whether `quantity` is an amount Max can be bought at. */
export function isMaxPlanQuantity(quantity: number | null | undefined): quantity is number {
  return (
    typeof quantity === "number" &&
    Number.isInteger(quantity) &&
    quantity >= MAX_PLAN_MIN_QUANTITY &&
    quantity <= MAX_PLAN_MAX_QUANTITY
  );
}

/**
 * The monthly pool of Max at `quantity`: $200 at 12, $10 more per unit up to 20 ($280)
 * and $5 more per unit from there ($330 at 30). The rate falls so that paying more on
 * one account is never a reason to open a second one for the base rate. Throws on a
 * quantity Max is not sold at; check {@link isMaxPlanQuantity} first.
 */
export function maxPlanPoolUsd(quantity: number): number {
  if (!isMaxPlanQuantity(quantity)) throw new Error("Not a Max plan quantity.");
  const fullRateUnits = Math.min(quantity, MAX_PLAN_FULL_RATE_QUANTITY) - MAX_PLAN_MIN_QUANTITY;
  const reducedRateUnits = Math.max(quantity - MAX_PLAN_FULL_RATE_QUANTITY, 0);
  return (
    MAX_PLAN_BASE_POOL_USD +
    fullRateUnits * MAX_PLAN_FULL_RATE_USD +
    reducedRateUnits * MAX_PLAN_REDUCED_RATE_USD
  );
}

/**
 * What a change of the amount on Max does:
 *
 * - `raise`: applies at once within the current billing period. The difference for the
 *   whole period is charged and the pool grows by the difference; usage so far and the
 *   renewal date stay. (Starting a new billing cycle, as plan upgrades do, would credit
 *   the unused days of a pool that may already be spent, on every ¥100 step.)
 * - `lower`: applies when the paid period ends, like a plan downgrade.
 * - `none`: the same amount.
 */
export type MaxPlanChangeKind = "raise" | "lower" | "none";

export function getMaxPlanChangeKind(fromQuantity: number, toQuantity: number): MaxPlanChangeKind {
  if (toQuantity === fromQuantity) return "none";
  return toQuantity > fromQuantity ? "raise" : "lower";
}
