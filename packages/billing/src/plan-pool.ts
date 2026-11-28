import { isMaxPlanQuantity, maxPlanPoolUsd } from "./max-plan";
import { getPlanInterval, getPlanTier, type PlanFamily } from "./plans";
import { addUtcMonths } from "./usage-period";
import {
  LEGACY_USAGE_POOL_USD,
  type SubscriptionTier,
  USAGE_POOL_CHANGE_AT,
  USAGE_POOL_USD,
} from "./usage-pool";

/** The plan columns of a billing row that decide its limits and pool. */
export type PlanPoolInput = {
  planId: string | null | undefined;
  /** `billing.plan_quantity`: the amount chosen on Max. */
  quantity?: number | null;
  /** `billing.current_period_end`. */
  cycleEnd?: Date | null;
};

/**
 * The tier whose limits a plan family carries: team plans and Max are `pro`. Max at a
 * quantity it is not sold at (a subscription edited outside the app) counts as Free,
 * so a smaller payment never buys Pro limits. An unknown plan is Free.
 */
export function planFamilyTier(
  family: PlanFamily | null,
  quantity?: number | null,
): SubscriptionTier {
  if (family === "max") return isMaxPlanQuantity(quantity) ? "pro" : "free";
  if (family === "team") return "pro";
  return family ?? "free";
}

/**
 * When the billing period that contains `now` started: one month (a year on yearly
 * plans) before its end. `cycleEnd` is the end of the period the billing row records;
 * a renewal the webhook has not recorded yet is stepped over, as `usagePeriodAt` does.
 */
export function billingPeriodStartAt(
  planId: string | null | undefined,
  cycleEnd: Date,
  now: Date,
): Date {
  const months = getPlanInterval(planId) === "yearly" ? 12 : 1;
  let steps = 0;
  while (addUtcMonths(cycleEnd, steps * months) <= now) steps++;
  return addUtcMonths(cycleEnd, (steps - 1) * months);
}

/**
 * The monthly pool in USD of the paid plan in effect, for a plan whose family is
 * `family` (pass it when the host resolves families itself; the default reads the
 * plan id).
 *
 * - Go: its fixed pool.
 * - Plus, Pro and team plans: the current pool, or the pool from before
 *   {@link USAGE_POOL_CHANGE_AT} while the billing period that started before it runs.
 *   A monthly plan moves to the current pool at its next renewal, a yearly plan when
 *   its year ends; starting or upgrading a plan starts a new period and so the current
 *   pool at once.
 * - Max: the pool of the amount paid.
 *
 * Returns null when the plan carries no paid pool (see {@link planFamilyTier}).
 */
export function planPoolUsd(
  plan: PlanPoolInput,
  now: Date,
  family: PlanFamily | null = getPlanTier(plan.planId),
): number | null {
  const tier = planFamilyTier(family, plan.quantity);
  if (tier === "free") return null;
  if (family === "max") return maxPlanPoolUsd(plan.quantity!);
  if (tier === "go") return USAGE_POOL_USD.go;
  const startedBeforeChange =
    plan.cycleEnd != null &&
    billingPeriodStartAt(plan.planId, plan.cycleEnd, now) < USAGE_POOL_CHANGE_AT;
  return (startedBeforeChange ? LEGACY_USAGE_POOL_USD : USAGE_POOL_USD)[tier];
}
