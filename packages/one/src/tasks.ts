import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { oneTasks } from "@deniai/db";
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";

import type { OneTask } from "./contract";
import { OneError } from "./errors";
import { createId } from "./ids";
import { db, type OneDatabase } from "./runtime";

/**
 * Background work on Postgres (`one_tasks`). A worker claims `queued` rows with
 * `FOR UPDATE SKIP LOCKED`, so concurrent schedulers never take the same task, and holds
 * a lease that heartbeats renew. Only the lease owner renews or finishes a task. A lease
 * that runs out while the task is running marks it `interrupted`: the run may already
 * have had effects, so it is not replayed.
 */

/** How long a claim lasts without a heartbeat. */
export const TASK_LEASE_MS = 2 * 60_000;
export const TASK_HEARTBEAT_MS = 20_000;

/** This process as a lease owner. */
export const WORKER_ID = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

export type TaskRow = typeof oneTasks.$inferSelect;

/** What a schedule's task runs: the schedule as it was when the task was queued. */
export type ScheduleTaskInput = {
  name: string;
  instructions: string;
  revision: number;
  locale: "en" | "ja";
};

const iso = (value: Date | null) => value?.toISOString() ?? null;

export function toTask(row: TaskRow): OneTask {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    title: row.title,
    scheduleId: row.scheduleId,
    result: row.result,
    error: row.error,
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

const RECENT_TASKS = 30;

/** Recent tasks, newest first; every task that has not ended is included. */
export async function listTasks(userId: string): Promise<OneTask[]> {
  const [recent, active] = await Promise.all([
    db
      .select()
      .from(oneTasks)
      .where(eq(oneTasks.userId, userId))
      .orderBy(desc(oneTasks.createdAt))
      .limit(RECENT_TASKS),
    db
      .select()
      .from(oneTasks)
      .where(and(eq(oneTasks.userId, userId), inArray(oneTasks.status, ["queued", "running"]))),
  ]);
  const seen = new Set(recent.map((row) => row.id));
  return [...recent, ...active.filter((row) => !seen.has(row.id))]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map(toTask);
}

/**
 * Queue a run of a schedule. `idempotencyKey` names the slot (`<schedule id>:<slot time>`):
 * queuing the same slot again returns the task that is already there, with `created: false`.
 */
export async function enqueueTask(
  options: {
    userId: string;
    scheduleId: string;
    title: string;
    input: ScheduleTaskInput;
    idempotencyKey: string;
  },
  database: Pick<OneDatabase, "insert" | "select"> = db,
): Promise<{ task: TaskRow; created: boolean }> {
  const [created] = await database
    .insert(oneTasks)
    .values({
      id: createId("task"),
      userId: options.userId,
      kind: "schedule",
      status: "queued",
      title: options.title,
      scheduleId: options.scheduleId,
      input: options.input,
      idempotencyKey: options.idempotencyKey,
    })
    .onConflictDoNothing({ target: [oneTasks.userId, oneTasks.idempotencyKey] })
    .returning();
  if (created) return { task: created, created: true };
  const [existing] = await database
    .select()
    .from(oneTasks)
    .where(
      and(eq(oneTasks.userId, options.userId), eq(oneTasks.idempotencyKey, options.idempotencyKey)),
    )
    .limit(1);
  if (!existing) throw new Error("Task disappeared while it was being queued");
  return { task: existing, created: false };
}

/** A schedule's task that has not ended yet, if any. */
export async function activeTaskOfSchedule(userId: string, scheduleId: string) {
  const [row] = await db
    .select()
    .from(oneTasks)
    .where(
      and(
        eq(oneTasks.userId, userId),
        eq(oneTasks.scheduleId, scheduleId),
        inArray(oneTasks.status, ["queued", "running"]),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Claim up to `limit` queued tasks for `workerId`, oldest first. */
export async function claimTasks(
  limit: number,
  options: { workerId?: string; at?: Date } = {},
): Promise<TaskRow[]> {
  if (limit <= 0) return [];
  const at = options.at ?? new Date();
  const workerId = options.workerId ?? WORKER_ID;
  return db.transaction(async (tx) => {
    const candidates = await tx
      .select({ id: oneTasks.id })
      .from(oneTasks)
      .where(eq(oneTasks.status, "queued"))
      .orderBy(asc(oneTasks.createdAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (candidates.length === 0) return [];
    return tx
      .update(oneTasks)
      .set({
        status: "running",
        lockedBy: workerId,
        leaseExpiresAt: new Date(at.getTime() + TASK_LEASE_MS),
        startedAt: at,
        updatedAt: at,
      })
      .where(
        inArray(
          oneTasks.id,
          candidates.map((row) => row.id),
        ),
      )
      .returning();
  });
}

const ownedBy = (id: string, workerId: string) =>
  and(eq(oneTasks.id, id), eq(oneTasks.status, "running"), eq(oneTasks.lockedBy, workerId));

/**
 * Renew the lease of a task this worker runs. `alive: false` means the lease was lost (the
 * task was recovered as interrupted, or its account was deleted): stop working on it.
 */
export async function heartbeatTask(
  id: string,
  options: { workerId?: string; at?: Date } = {},
): Promise<{ alive: boolean; cancelRequested: boolean }> {
  const at = options.at ?? new Date();
  const [row] = await db
    .update(oneTasks)
    .set({ leaseExpiresAt: new Date(at.getTime() + TASK_LEASE_MS), updatedAt: at })
    .where(ownedBy(id, options.workerId ?? WORKER_ID))
    .returning({ cancelRequestedAt: oneTasks.cancelRequestedAt });
  return { alive: Boolean(row), cancelRequested: Boolean(row?.cancelRequestedAt) };
}

/**
 * End a task this worker runs. Returns null when the lease was lost, in which case nothing
 * is written. Pass the caller's transaction to end the task together with its effects.
 */
export async function finishTask(
  id: string,
  outcome: {
    status: "completed" | "failed" | "cancelled";
    result?: string | null;
    error?: string | null;
  },
  options: { workerId?: string; at?: Date; database?: Pick<OneDatabase, "update"> } = {},
): Promise<TaskRow | null> {
  const at = options.at ?? new Date();
  const [row] = await (options.database ?? db)
    .update(oneTasks)
    .set({
      status: outcome.status,
      result: outcome.result ?? null,
      error: outcome.error ?? null,
      finishedAt: at,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: at,
    })
    .where(ownedBy(id, options.workerId ?? WORKER_ID))
    .returning();
  return row ?? null;
}

export const INTERRUPTED_MESSAGE =
  "The server stopped while this task was running. It may have finished part of the work; it was not run again.";

/** Mark running tasks whose lease ran out as interrupted. Returns them. */
export async function recoverExpiredTasks(at: Date = new Date()): Promise<TaskRow[]> {
  return db
    .update(oneTasks)
    .set({
      status: "interrupted",
      error: INTERRUPTED_MESSAGE,
      finishedAt: at,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: at,
    })
    .where(and(eq(oneTasks.status, "running"), lt(oneTasks.leaseExpiresAt, at)))
    .returning();
}

/**
 * Cancel a task. A queued one ends at once; a running one is flagged and its runner stops
 * at the next heartbeat or model step. A task that already ended is returned as it is.
 */
export async function cancelTask(userId: string, id: string): Promise<OneTask> {
  const at = new Date();
  const mine = and(eq(oneTasks.userId, userId), eq(oneTasks.id, id));
  const [queued] = await db
    .update(oneTasks)
    .set({ status: "cancelled", finishedAt: at, cancelRequestedAt: at, updatedAt: at })
    .where(and(mine, eq(oneTasks.status, "queued")))
    .returning();
  if (queued) return toTask(queued);
  const [running] = await db
    .update(oneTasks)
    .set({ cancelRequestedAt: at, updatedAt: at })
    .where(and(mine, eq(oneTasks.status, "running")))
    .returning();
  if (running) return toTask(running);
  const [row] = await db.select().from(oneTasks).where(mine).limit(1);
  if (!row) throw new OneError("not_found", "Task not found.");
  return toTask(row);
}

/** End the queued tasks of a schedule that was deleted; a running one is flagged. */
export async function cancelTasksOfSchedule(userId: string, scheduleId: string) {
  const at = new Date();
  const ofSchedule = and(eq(oneTasks.userId, userId), eq(oneTasks.scheduleId, scheduleId));
  await db
    .update(oneTasks)
    .set({ status: "cancelled", finishedAt: at, cancelRequestedAt: at, updatedAt: at })
    .where(and(ofSchedule, eq(oneTasks.status, "queued")));
  await db
    .update(oneTasks)
    .set({ cancelRequestedAt: at, updatedAt: at })
    .where(and(ofSchedule, eq(oneTasks.status, "running")));
}
