import { configureOne, isOneConfigured, loadOneConfig, oneUsageBinding } from "@deniai/one";
import { db } from "@/db/drizzle";
import { env } from "@/env";
import { onShutdown } from "@/lib/shutdown.server";
import {
  consumeUsage,
  getUsageSummary,
  recordObservedUsage,
  recordOneCost,
  settleUsage,
} from "@/lib/usage";

/**
 * Binds `@deniai/one` to this app: its database, the shared usage engine and the
 * environment (`loadOneConfig(process.env)`). Every One API request calls
 * {@link ensureOneConfigured}; the first call configures the process and, unless
 * `ONE_SCHEDULER_ENABLED=false`, starts the scheduler that runs One's schedules. Several
 * web instances may run it: tasks are claimed with `FOR UPDATE SKIP LOCKED` and a
 * schedule slot is queued once.
 */

const globalForOne = globalThis as typeof globalThis & {
  deniOneWebConfigured?: boolean;
  deniOneWebSchedulerStop?: (() => Promise<void>) | null;
};

/** How long a deploy waits for running background tasks before the process exits. */
const SHUTDOWN_TIMEOUT_MS = 8_000;

export type OneSetup = { ok: true } | { ok: false; message: string };

export function ensureOneConfigured(): OneSetup {
  if (globalForOne.deniOneWebConfigured && isOneConfigured()) return { ok: true };
  try {
    configureOne({
      db,
      usage: oneUsageBinding({
        getUsageSummary,
        recordOneCost,
        consumeUsage,
        recordObservedUsage,
        settleUsage,
      }),
      config: loadOneConfig(process.env),
      logger: console,
    });
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  globalForOne.deniOneWebConfigured = true;
  if (env.ONE_SCHEDULER_ENABLED && !globalForOne.deniOneWebSchedulerStop) void startScheduler();
  return { ok: true };
}

async function startScheduler() {
  // Claimed before the import resolves, so concurrent first requests start one scheduler.
  globalForOne.deniOneWebSchedulerStop = async () => undefined;
  try {
    const { startScheduler: start } = await import("@deniai/one/scheduler");
    const stop = start();
    globalForOne.deniOneWebSchedulerStop = stop;
    // A task cut off by the timeout keeps its lease and is marked interrupted when it expires.
    onShutdown("one scheduler", async () => {
      globalForOne.deniOneWebSchedulerStop = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = await Promise.race([
        stop().then(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(true), SHUTDOWN_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      if (timedOut) console.warn("[one] running tasks did not finish before the shutdown timeout");
    });
    console.info("[one] scheduler started");
  } catch (error) {
    globalForOne.deniOneWebSchedulerStop = null;
    console.error("[one] scheduler failed to start", error);
  }
}

/** Starts One's scheduler at boot (production), so schedules run before anyone opens One. */
export function startOneAtBoot() {
  if (!env.ONE_ENABLED) return;
  const setup = ensureOneConfigured();
  if (!setup.ok) console.error("[one] not started:", setup.message);
}
