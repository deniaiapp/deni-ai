import { randomUUID } from "node:crypto";
import { getEffectiveTokenMultiplier } from "@deniai/ai/models";
import { calculateModelUsageAmount, type ModelTokenUsage } from "@deniai/ai/usage-amount";

import { OneError } from "./errors";
import { oneConfig, oneDeps, oneLogger } from "./runtime";

/**
 * One spends the monthly pool of the account's Deni AI plan, shared with chat and Flixa,
 * through the host's {@link OneUsageBinding}. Model calls spend it exactly like chat: an
 * estimate is reserved before the turn, the real amount (weighted tokens times the model's
 * usage tier) is settled after it, and what goes past the pool is paid from Max Mode
 * credits. Sandbox time is recorded after it is incurred (see ./computer.ts).
 */

type ModelResult = { usage?: ModelTokenUsage };

const USAGE_LIMIT_MESSAGE =
  "This month's Deni AI usage is used up. Upgrade the plan or wait for the next period to keep going.";

export function usageLimitError() {
  return new OneError("usage_limit", USAGE_LIMIT_MESSAGE);
}

/** The plan facts of the account; work that spends the pool needs `remaining`. */
export function getAccess(userId: string) {
  return oneDeps().usage.getAccess(userId);
}

export async function assertUsageRemaining(userId: string) {
  if (!(await getAccess(userId)).remaining) throw usageLimitError();
}

/** Catalog id of a model id that may carry the Deni AI API author prefix (`anthropic/...`). */
function catalogModelId(modelId: string) {
  return modelId.slice(modelId.lastIndexOf("/") + 1);
}

function usageUnits(result: ModelResult, modelId: string) {
  if (!result.usage) return 0;
  return calculateModelUsageAmount(catalogModelId(modelId), result.usage, oneConfig().usageWeights);
}

/** Reserved before a turn, as chat reserves its prompt estimate; the settlement corrects it. */
const RESERVATION_TOKENS = 2_048;

/** The model usage of one turn: a reservation on the shared pool, settled with what was spent. */
export type ModelUsage = {
  /** Count a finished model step. */
  add(result: ModelResult): void;
  /** The pool and the Max Mode credits this turn may spend are used up: stop the loop. */
  isSpent(): boolean;
  /** Settle what was spent. Safe to call more than once; never throws. */
  settle(): Promise<void>;
};

/**
 * Reserve usage for the model calls of one turn. Throws `usage_limit` when the pool is
 * spent and no Max Mode credits can carry the turn. Call `add` after each step and
 * `settle` when the turn ends, however it ends; a turn that never settles is recovered
 * from its last `add` by the host's usage job.
 */
export async function beginModelUsage(userId: string, modelId: string): Promise<ModelUsage> {
  const binding = oneDeps().usage;
  const reservationId = `one:${randomUUID()}:model`;
  const estimate = Math.max(
    1,
    Math.ceil(RESERVATION_TOKENS * getEffectiveTokenMultiplier(catalogModelId(modelId))),
  );
  let allowance: number | null;
  try {
    ({ allowance } = await binding.reserveUsage({ userId, reservationId, amount: estimate }));
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === "UsageLimitError") throw usageLimitError();
    throw error;
  }
  let spent = 0;
  let settled = false;
  return {
    add(result) {
      spent += usageUnits(result, modelId);
      if (settled) return;
      void binding
        .observeUsage({ userId, reservationId, amount: spent })
        .catch((error) => oneLogger().error("[one] observe model usage", error));
    },
    isSpent: () => allowance !== null && spent >= allowance,
    async settle() {
      if (settled) return;
      settled = true;
      try {
        await binding.settleUsage({ userId, reservationId, amount: spent });
      } catch (error) {
        oneLogger().error("[one] settle model usage", error);
      }
    },
  };
}

/** USD of sandbox time at the deployment's hourly rate (`ONE_COMPUTER_USD_PER_HOUR`). */
export function computerCostUsd(ms: number) {
  return (Math.max(0, ms) / 3_600_000) * oneConfig().computerUsdPerHour;
}

/** Record sandbox time in the shared ledger. Failures are logged, never thrown. */
export async function recordComputerTime(userId: string, ms: number) {
  const costUsd = computerCostUsd(ms);
  if (!(costUsd > 0)) return;
  try {
    await oneDeps().usage.recordCost({ userId, metric: "computer", costUsd });
  } catch (error) {
    oneLogger().error("[one] record computer time", error);
  }
}
