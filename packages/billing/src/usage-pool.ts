/** Paid plan of an account (team plans map to one of these). */
export type SubscriptionTier = "free" | "go" | "plus" | "pro";

/**
 * One monthly usage pool per plan, shared by Deni AI chat, Flixa, and Deni Run.
 *
 * The pool is priced in USD. Chat and Flixa spend weighted tokens (token
 * weights times the model's usage tier); Deni Run spends its provider cost.
 * Both are counted in usage units: 1M units = $0.50, so a Pro pool of $150
 * is 300M units.
 *
 * These are the pools of a billing period that starts on or after
 * {@link USAGE_POOL_CHANGE_AT}; an older period keeps {@link LEGACY_USAGE_POOL_USD}.
 * The Max plan has no fixed pool: it follows the amount paid (`maxPlanPoolUsd`), and
 * its other limits are those of `pro`. Resolve a paid plan's pool with `planPoolUsd`
 * (plan-pool.ts), not from this table.
 */
export const USAGE_POOL_USD: Readonly<Record<SubscriptionTier, number>> = {
  free: 10,
  go: 30,
  plus: 70,
  pro: 150,
};

/**
 * When the Plus and Pro pools went from $100 / $200 to $70 / $150. A plan whose
 * billing period (a month, or a year on yearly plans) started before this instant
 * keeps the old pool until that period ends.
 */
export const USAGE_POOL_CHANGE_AT = new Date("2026-12-01T00:00:00+09:00");

/** The Plus and Pro pools of a billing period that started before {@link USAGE_POOL_CHANGE_AT}. */
export const LEGACY_USAGE_POOL_USD: Readonly<Record<"plus" | "pro", number>> = {
  plus: 100,
  pro: 200,
};

/** Free accounts with a verified payment method (anti-abuse trust signal). */
export const VERIFIED_FREE_POOL_USD = 15;

/** Free accounts flagged at sign-up as part of a batch, until a card is verified. */
export const FLAGGED_FREE_POOL_USD = 2;

/** Usage units per USD: 1M units = $0.50. */
export const USAGE_UNITS_PER_USD = 2_000_000;

/** Deni Run records cost in micro-dollars: 1 micro-dollar = 2 units. */
export const USAGE_UNITS_PER_USD_MICRO = USAGE_UNITS_PER_USD / 1_000_000;

export function usdToUsageUnits(usd: number): number {
  return Math.round(usd * USAGE_UNITS_PER_USD);
}

export function usageUnitsToUsd(units: number): number {
  return units / USAGE_UNITS_PER_USD;
}
