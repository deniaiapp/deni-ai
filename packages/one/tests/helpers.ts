import { afterAll, beforeAll, beforeEach } from "vitest";

import {
  configureOneForTest,
  createOneTestDb,
  resetOneTables,
  seedTestUser,
  type OneTestDb,
} from "../src/testing";

type Overrides = Parameters<typeof configureOneForTest>[1];

/**
 * One PGlite database per test file, emptied before each test, with the users `alice` and
 * `bob` and the runtime configured with what `overrides` returns.
 */
export function useOneTestDb(overrides: () => Overrides = () => ({})) {
  const context = {} as OneTestDb;
  beforeAll(async () => {
    Object.assign(context, await createOneTestDb());
  }, 120_000);
  afterAll(async () => {
    await context.pglite.close();
  });
  beforeEach(async () => {
    await resetOneTables(context.pglite);
    await seedTestUser(context.pglite, "alice");
    await seedTestUser(context.pglite, "bob");
    configureOneForTest(context, overrides());
  });
  return context;
}

/** Spend the whole pool of a Free account ($10) and more, as Deni Run time. */
export async function spendPool(testDb: OneTestDb, userId: string) {
  await testDb.pglite.query(
    `INSERT INTO product_usage (user_id, product, metric, unit, period_start, used)
     VALUES ($1, 'run', 'computer', 'usd_micros',
       date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', 50000000)`,
    [userId],
  );
}

export async function rows<T>(testDb: OneTestDb, query: string, params: unknown[] = []) {
  return (await testDb.pglite.query<T>(query, params)).rows;
}
