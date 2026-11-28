/**
 * Usage tiers and the quota multiplier of each, shared by Deni AI chat and
 * Flixa: each token of a model counts as its tier's multiplier toward the
 * monthly pool.
 *
 * The ladder follows API cost. With the default token weights (input 1, output 5)
 * and 1M units = $0.50, a model breaks even at a multiplier of twice its standard
 * input price per 1M tokens: $0.50 -> 1x, $1 -> 2x, $2 -> 4x, $4 -> 8x, $8 -> 16x.
 * A model takes the tier at or just under that value, so $1 of pool buys at most
 * about $1 of API usage.
 */
export const USAGE_TIER_MULTIPLIERS = {
  1: 1,
  2: 2,
  3: 4,
  4: 8,
  5: 16,
} as const;

export type UsageTier = keyof typeof USAGE_TIER_MULTIPLIERS;

/** Multiplier of a usage tier; `undefined` means Tier 1 (1x). */
export function getUsageTierMultiplier(tier: UsageTier | undefined): number {
  return tier ? USAGE_TIER_MULTIPLIERS[tier] : 1;
}
