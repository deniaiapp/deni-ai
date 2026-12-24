import { oneAgents, oneSchedules } from "@deniai/db";
import { generateText, isStepCount } from "ai";
import { and, asc, eq, isNotNull, lte } from "drizzle-orm";

import { buildInstructions, createTools, toolApproval } from "./agent";
import { loadAgent } from "./agent-store";
import { releaseComputer } from "./computer";
import { nextCron } from "./cron";
import { saveMessage } from "./conversation";
import { errorMessage, isOneError } from "./errors";
import { listMemories } from "./memories";
import { resolveModel } from "./model";
import { db, isOneConfigured, oneCapabilities, oneConfig, oneLogger } from "./runtime";
import { enqueueScheduleRun } from "./schedules";
import {
  claimTasks,
  finishTask,
  heartbeatTask,
  recoverExpiredTasks,
  TASK_HEARTBEAT_MS,
  type ScheduleTaskInput,
  type TaskRow,
} from "./tasks";
import { assertUsageRemaining, beginModelUsage } from "./usage";

/**
 * The background side of One. A tick recovers tasks whose worker died, queues a task for
 * every schedule that is due, and claims and runs queued tasks up to the concurrency. Any
 * number of processes may tick against the same database: due schedules and tasks are
 * taken with row locks, and a schedule slot is one task whoever queues it.
 */

const DEFAULT_INTERVAL_MS = 30_000;
const DUE_BATCH = 100;
const MAX_STEPS = 30;
const RESULT_LINE_LENGTH = 200;

/** The tasks this process is running. */
const running = new Map<string, Promise<void>>();

/** Resolves once every task this process is running has ended. */
export async function idle(): Promise<void> {
  while (running.size > 0) await Promise.allSettled(running.values());
}

/** Queue a task for each due schedule and move it to its next time. */
async function enqueueDueSchedules(now: Date) {
  return db.transaction(async (tx) => {
    // Locked rows are another scheduler's: it queues them, we skip them.
    const due = await tx
      .select()
      .from(oneSchedules)
      .where(
        and(
          eq(oneSchedules.enabled, true),
          isNotNull(oneSchedules.nextRunAt),
          lte(oneSchedules.nextRunAt, now),
        ),
      )
      .orderBy(asc(oneSchedules.nextRunAt))
      .limit(DUE_BATCH)
      .for("update", { skipLocked: true });
    for (const schedule of due) {
      let nextRunAt: Date | null = null;
      let lastError = schedule.lastError;
      try {
        // From now, not from the missed slot: after downtime a schedule runs once, not once
        // per slot it missed.
        nextRunAt = nextCron(schedule.cron, schedule.timezone, now);
      } catch (error) {
        lastError = errorMessage(error);
      }
      await tx
        .update(oneSchedules)
        .set({ nextRunAt, lastError, updatedAt: now })
        .where(eq(oneSchedules.id, schedule.id));
      // In the same transaction: the schedule moves on exactly when its task exists. The
      // slot is the time it was due, so the same slot can never be queued twice.
      await enqueueScheduleRun(schedule, schedule.nextRunAt!.toISOString(), tx);
    }
    return due.length;
  });
}

async function setScheduleError(task: TaskRow, lastError: string) {
  if (!task.scheduleId) return;
  await db
    .update(oneSchedules)
    .set({ lastError: lastError.slice(0, 500), updatedAt: new Date() })
    .where(and(eq(oneSchedules.userId, task.userId), eq(oneSchedules.id, task.scheduleId)));
}

function firstLine(text: string) {
  const line =
    text
      .split("\n")
      .find((item) => item.trim())
      ?.trim() ?? "";
  return line.length > RESULT_LINE_LENGTH ? `${line.slice(0, RESULT_LINE_LENGTH - 1)}…` : line;
}

/** One background run of the agent for a claimed task; returns its reply. */
async function runAgent(
  task: TaskRow,
  input: ScheduleTaskInput,
  run: { signal: AbortSignal; onStep: () => Promise<void> },
) {
  const { userId } = task;
  const capabilities = oneCapabilities();
  await assertUsageRemaining(userId);
  const [agent, memories] = await Promise.all([loadAgent(userId), listMemories(userId)]);
  const { model, modelId, providerOptions } = await resolveModel(userId, agent.mode);
  const usage = await beginModelUsage(userId, modelId);
  try {
    const result = await generateText({
      model,
      instructions: buildInstructions({
        agent,
        memories,
        // A scheduled run starts from its own instructions and the memory, not from the
        // conversation or its summary.
        summary: null,
        capabilities,
        locale: input.locale,
        schedule: { name: input.name },
      }),
      prompt: input.instructions,
      tools: createTools({ userId, locale: input.locale }, capabilities),
      toolApproval: toolApproval({ userId, background: true }),
      stopWhen: [isStepCount(MAX_STEPS), () => usage.isSpent()],
      providerOptions,
      abortSignal: run.signal,
      onStepEnd: async (step) => {
        usage.add(step);
        await run.onStep();
      },
    });
    return result.text.trim();
  } finally {
    await usage.settle();
  }
}

/** Run a task this process claimed, to its end. Never throws. */
async function runTask(task: TaskRow) {
  const input = task.input as ScheduleTaskInput;
  const abort = new AbortController();
  let cancelled = false;
  // Renewing the lease is also how a cancellation or a lost lease reaches the run: on a
  // timer while a step is slow, and after every step so the next one does not start.
  const checkLease = async () => {
    const { alive, cancelRequested } = await heartbeatTask(task.id);
    if (alive && !cancelRequested) return;
    cancelled = cancelRequested;
    abort.abort();
  };
  const heartbeat = setInterval(() => {
    void checkLease().catch((error) => oneLogger().error("[one] task heartbeat", error));
  }, TASK_HEARTBEAT_MS);
  heartbeat.unref?.();
  try {
    const [schedule] = task.scheduleId
      ? await db
          .select()
          .from(oneSchedules)
          .where(and(eq(oneSchedules.userId, task.userId), eq(oneSchedules.id, task.scheduleId)))
          .limit(1)
      : [];
    if (!schedule || schedule.revision !== input.revision) {
      await finishTask(task.id, {
        status: "cancelled",
        result: "The schedule was changed or deleted before this run started.",
      });
      return;
    }
    const text =
      (await runAgent(task, input, { signal: abort.signal, onStep: checkLease })) ||
      "The task finished without a reply.";
    // Cancelled or lost during the last step: the reply is not posted.
    abort.signal.throwIfAborted();
    const now = new Date();
    // The task ends together with its effects, and only if this worker still owns it: a
    // run whose lease was lost has been marked interrupted and must not also post a reply.
    await db.transaction(async (tx) => {
      const finished = await finishTask(
        task.id,
        { status: "completed", result: firstLine(text) },
        { at: now, database: tx },
      );
      if (!finished) return;
      await saveMessage(
        task.userId,
        {
          id: `${task.id}_reply`,
          role: "assistant",
          parts: [{ type: "text", text }],
          metadata: {
            schedule: { id: schedule.id, name: schedule.name },
            taskId: task.id,
            createdAt: now.toISOString(),
          },
        },
        tx,
      );
      await tx
        .update(oneAgents)
        .set({ unread: true, updatedAt: now })
        .where(eq(oneAgents.userId, task.userId));
      await tx
        .update(oneSchedules)
        .set({ lastRunAt: now, lastError: null, updatedAt: now })
        .where(eq(oneSchedules.id, schedule.id));
    });
  } catch (error) {
    if (cancelled) {
      await finishTask(task.id, { status: "cancelled", result: "Cancelled." }).catch(() => null);
      return;
    }
    // A lost lease aborts the run too; then there is nothing left to record here.
    if (abort.signal.aborted) return;
    if (!isOneError(error)) oneLogger().error("[one] task", error);
    const message = errorMessage(error);
    await finishTask(task.id, { status: "failed", error: message }).catch(() => null);
    await setScheduleError(task, message).catch(() => undefined);
  } finally {
    clearInterval(heartbeat);
    await releaseComputer(task.userId);
  }
}

/**
 * One pass of the scheduler. It returns once the tasks it claimed have started, not when
 * they end; {@link idle} waits for them.
 */
export async function tick(): Promise<{ recovered: number; due: number; started: number }> {
  if (!isOneConfigured()) return { recovered: 0, due: 0, started: 0 };
  const now = new Date();
  const recovered = await recoverExpiredTasks(now);
  for (const task of recovered) {
    await setScheduleError(task, task.error ?? "The task was interrupted.");
  }
  const due = await enqueueDueSchedules(now);
  const claimed = await claimTasks(oneConfig().schedulerConcurrency - running.size);
  for (const task of claimed) {
    const run = runTask(task).finally(() => running.delete(task.id));
    running.set(task.id, run);
  }
  return { recovered: recovered.length, due, started: claimed.length };
}

/**
 * Tick on an interval. The returned function stops claiming new work and resolves once the
 * tasks this process is running have ended, so a host can shut down without interrupting
 * them.
 */
export function startScheduler(options: { intervalMs?: number } = {}): () => Promise<void> {
  let stopped = false;
  let ticking: Promise<unknown> = Promise.resolve();
  const pass = () => {
    if (stopped) return;
    // One pass at a time: a slow database must not stack passes up.
    ticking = ticking.then(() =>
      stopped ? undefined : tick().catch((error) => oneLogger().error("[one] scheduler", error)),
    );
  };
  const timer = setInterval(pass, options.intervalMs ?? DEFAULT_INTERVAL_MS);
  timer.unref?.();
  pass();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await ticking;
    await idle();
  };
}
