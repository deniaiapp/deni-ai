import { and, eq, gt, inArray } from "drizzle-orm";
import { productUsage, usageQuota } from "@deniai/db";

import type { UsageWindow } from "../usage-period";
import type { UsageEngineDatabase } from "./database";

export type UsageResetDatabase = Pick<UsageEngineDatabase, "select" | "update">;

/**
 * Whether clearing the user's usage would change anything: live shared-pool usage
 * (the model calls of every product in `usage_quota`) or Deni Run or Deni One time in the
 * current usage period (their `product_usage` ledger, which the pool counts alongside the
 * quota). `period`
 * is the user's current usage period (the engine's `getUsagePeriod`).
 */
export async function hasResettableUsage(
  userId: string,
  now: Date,
  period: UsageWindow,
  database: Pick<UsageEngineDatabase, "select">,
) {
  const [quotaRows, timeRows] = await Promise.all([
    database
      .select({ userId: usageQuota.userId })
      .from(usageQuota)
      .where(
        and(
          eq(usageQuota.userId, userId),
          eq(usageQuota.unit, "units"),
          gt(usageQuota.used, 0),
          gt(usageQuota.periodEnd, now),
          eq(usageQuota.periodEnd, period.end),
        ),
      )
      .limit(1),
    database
      .select({ userId: productUsage.userId })
      .from(productUsage)
      .where(
        and(
          eq(productUsage.userId, userId),
          inArray(productUsage.product, ["run", "one"]),
          eq(productUsage.unit, "usd_micros"),
          eq(productUsage.periodStart, period.start),
          gt(productUsage.used, 0),
        ),
      )
      .limit(1),
  ]);
  return quotaRows.length > 0 || timeRows.length > 0;
}

/**
 * Clears the user's own usage of the shared pool: the quota rows and the product
 * ledger of the current usage period (Deni Run's and Deni One's time and each product's split of
 * the quota). Charges already incurred (Max Mode credits, invoices) and teammates'
 * usage stay as they are. Run it in the caller's transaction, with the user locked.
 */
export async function resetUserUsage(
  userId: string,
  now: Date,
  period: UsageWindow,
  database: UsageResetDatabase,
) {
  await database
    .update(usageQuota)
    .set({ used: 0, periodStart: now, updatedAt: now })
    .where(eq(usageQuota.userId, userId));
  await database
    .update(productUsage)
    .set({ used: 0, updatedAt: now })
    .where(and(eq(productUsage.userId, userId), eq(productUsage.periodStart, period.start)));
}
