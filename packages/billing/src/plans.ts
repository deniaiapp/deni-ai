/** Stripe-backed plan ids of Deni AI (individual and team plans). */
export type IndividualPlanId =
  | "go_monthly"
  | "plus_monthly"
  | "plus_yearly"
  | "pro_monthly"
  | "pro_yearly"
  | "max_flex_monthly";

export type TeamPlanId = "pro_team_monthly" | "pro_team_yearly";

export type BillingPlanId = IndividualPlanId | TeamPlanId;

/**
 * The plan family of a plan id; team plans carry Pro limits, and so does Max, whose
 * pool follows the amount paid (max-plan.ts).
 */
export type PlanFamily = "go" | "plus" | "pro" | "team" | "max";

export const PLAN_FAMILY_BY_ID: ReadonlyMap<BillingPlanId, PlanFamily> = new Map<
  BillingPlanId,
  PlanFamily
>([
  ["go_monthly", "go"],
  ["plus_monthly", "plus"],
  ["plus_yearly", "plus"],
  ["pro_monthly", "pro"],
  ["pro_yearly", "pro"],
  ["max_flex_monthly", "max"],
  ["pro_team_monthly", "team"],
  ["pro_team_yearly", "team"],
]);

/** The family of a known plan id; `null` for no plan or an unknown (removed) plan. */
export function getPlanTier(planId: string | null | undefined): PlanFamily | null {
  if (!planId) {
    return null;
  }

  return PLAN_FAMILY_BY_ID.get(planId as BillingPlanId) ?? null;
}

/** Billing statuses that keep a plan's limits (a canceled plan also keeps them until its period ends). */
export const ACTIVE_BILLING_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "trialing",
  "past_due",
  "paid",
]);

/** Max Mode (prepaid credits past the plan's pool) is available on every paid plan. */
export function isMaxModeEligible(planId: string | null | undefined): boolean {
  return getPlanTier(planId) !== null;
}

/** Statuses whose plan can spend Max Mode credits: a renewing subscription. */
export const MAX_MODE_USABLE_STATUSES: ReadonlySet<string> = new Set(["active"]);

/** How often a plan is billed, read from its id; `null` for no plan or an unknown one. */
export function getPlanInterval(planId: string | null | undefined): "monthly" | "yearly" | null {
  if (getPlanTier(planId) === null) return null;
  return planId!.endsWith("_yearly") ? "yearly" : "monthly";
}

const PLAN_FAMILY_RANK: Readonly<Record<PlanFamily, number>> = {
  go: 1,
  plus: 2,
  pro: 3,
  team: 3,
  max: 4,
};

/**
 * What a change of plan does to the subscription:
 *
 * - `upgrade`: a higher tier, or the same tier billed yearly instead of monthly. It
 *   applies at once; what is charged and whether the usage carries on depends on the
 *   billing intervals ({@link getUpgradeBilling}).
 * - `downgrade`: a lower tier, or the same tier billed monthly instead of yearly. It
 *   applies when the paid period ends and gives no credit. Applied at once it would
 *   refund time whose pool may already be spent, and upgrading again would buy a new
 *   pool for the price of a day.
 * - `none`: the same plan.
 *
 * A current plan this build does not know counts as below every plan. A change of
 * the amount paid on Max keeps the plan id and is not a plan change: see
 * `getMaxPlanChangeKind` (max-plan.ts).
 */
export type PlanChangeKind = "upgrade" | "downgrade" | "none";

/**
 * How an upgrade is charged, and what it does to the billing cycle and so to the usage
 * (the usage period follows the cycle):
 *
 * - `period_difference` (monthly to monthly): the cycle is kept. The difference between
 *   the two prices for the whole period is charged, whatever the day, and the pool grows
 *   to the new plan's; usage so far and the renewal date stay. A pool is a quantity per
 *   period, not per day: a difference prorated by the days left would sell most of a
 *   larger pool for a fraction of its price at the end of every period.
 * - `prorated_difference` (yearly to yearly): the cycle is kept and the difference is
 *   charged for the time left in the year, since the year's remaining months each bring
 *   a pool. The current month's usage stays.
 * - `new_cycle` (the interval changes, or the current plan is unknown): Stripe starts a
 *   new billing cycle whenever the interval changes. The new plan is paid in full, less
 *   the unused time on the old one, and the usage starts over with the new cycle.
 *
 * Keeping the cycle is what keeps the usage: a new cycle on every upgrade would hand
 * out a fresh pool, and credit the unused days of one already spent, at each step up.
 */
export type UpgradeBilling = "period_difference" | "prorated_difference" | "new_cycle";

export function getUpgradeBilling(
  fromPlanId: string | null | undefined,
  toPlanId: string | null | undefined,
): UpgradeBilling {
  const from = getPlanInterval(fromPlanId);
  const to = getPlanInterval(toPlanId);
  if (!from || from !== to) return "new_cycle";
  return to === "yearly" ? "prorated_difference" : "period_difference";
}

export function getPlanChangeKind(
  fromPlanId: string | null | undefined,
  toPlanId: string | null | undefined,
): PlanChangeKind {
  const from = getPlanTier(fromPlanId);
  const to = getPlanTier(toPlanId);
  if (!to || !from) return "upgrade";
  if (fromPlanId === toPlanId) return "none";
  if (PLAN_FAMILY_RANK[to] !== PLAN_FAMILY_RANK[from]) {
    return PLAN_FAMILY_RANK[to] > PLAN_FAMILY_RANK[from] ? "upgrade" : "downgrade";
  }
  return getPlanInterval(toPlanId) === "yearly" && getPlanInterval(fromPlanId) === "monthly"
    ? "upgrade"
    : "downgrade";
}
