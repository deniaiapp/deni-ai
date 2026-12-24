import type { UsageEngine } from "@deniai/billing/server";

import type { OneUsageBinding } from "./runtime";

/** Bind One's usage checks and charges to the shared usage engine. */
export function oneUsageBinding(
  engine: Pick<
    UsageEngine,
    "getUsageSummary" | "recordOneCost" | "consumeUsage" | "recordObservedUsage" | "settleUsage"
  >,
): OneUsageBinding {
  return {
    getAccess: async (userId) => {
      const summary = await engine.getUsageSummary({ userId });
      const used = summary.pool
        ? summary.pool.used.chat +
          summary.pool.used.flixa +
          summary.pool.used.run +
          summary.pool.used.one
        : 0;
      return {
        tier: summary.tier,
        hasVerifiedPaymentMethod: summary.hasVerifiedPaymentMethod,
        // `maxModeEnabled` is only true while credits are left (the engine clears it at 0).
        remaining: (summary.pool ? used < summary.pool.limit : false) || summary.maxModeEnabled,
      };
    },
    // One's model calls are reservations on the one shared quota row, recorded for `one`.
    reserveUsage: async ({ userId, reservationId, amount }) => {
      const reservation = await engine.consumeUsage({
        userId,
        category: "basic",
        product: "one",
        reservationId,
        amount,
      });
      return { allowance: reservation.allowance };
    },
    observeUsage: (input) => engine.recordObservedUsage(input),
    settleUsage: async (input) => {
      await engine.settleUsage(input);
    },
    recordCost: (input) => engine.recordOneCost(input),
  };
}
