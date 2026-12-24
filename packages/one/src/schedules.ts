import { oneSchedules } from "@deniai/db";
import { and, asc, eq, sql } from "drizzle-orm";

import { loadAgent } from "./agent-store";
import type { OneSchedule, OneScheduleInput, OneTask } from "./contract";
import { cronMinGapMinutes, isValidTimezone, nextCron } from "./cron";
import { OneError } from "./errors";
import { createId } from "./ids";
import { db } from "./runtime";
import { activeTaskOfSchedule, cancelTasksOfSchedule, enqueueTask, toTask } from "./tasks";

export const MAX_SCHEDULES = 20;
/** A schedule is a model run each time: more often than this is a mistake, not a plan. */
export const MIN_SCHEDULE_GAP_MINUTES = 15;
const MAX_NAME_LENGTH = 80;
const MAX_INSTRUCTIONS_LENGTH = 4_000;

export type ScheduleRow = typeof oneSchedules.$inferSelect;
type Locale = "en" | "ja";

const iso = (value: Date | null) => value?.toISOString() ?? null;

export function toSchedule(row: ScheduleRow): OneSchedule {
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions,
    cron: row.cron,
    timezone: row.timezone,
    enabled: row.enabled,
    lastRunAt: iso(row.lastRunAt),
    nextRunAt: iso(row.nextRunAt),
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSchedules(userId: string): Promise<OneSchedule[]> {
  const rows = await db
    .select()
    .from(oneSchedules)
    .where(eq(oneSchedules.userId, userId))
    .orderBy(asc(oneSchedules.createdAt), asc(oneSchedules.id));
  return rows.map(toSchedule);
}

async function scheduleRow(userId: string, id: string) {
  const [row] = await db
    .select()
    .from(oneSchedules)
    .where(and(eq(oneSchedules.userId, userId), eq(oneSchedules.id, id)))
    .limit(1);
  if (!row) throw new OneError("not_found", "Schedule not found.");
  return row;
}

function text(value: unknown, field: string, max: number) {
  if (typeof value !== "string" || !value.trim()) {
    throw new OneError("invalid_schedule", `A schedule needs ${field}.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new OneError(
      "invalid_schedule",
      `The schedule's ${field} can be at most ${max} characters.`,
    );
  }
  return trimmed;
}

function validTimezone(value: unknown) {
  if (typeof value !== "string" || !isValidTimezone(value)) {
    throw new OneError(
      "invalid_timezone",
      "Unknown time zone. Use an IANA name such as Asia/Tokyo or America/New_York.",
    );
  }
  return value;
}

/** A normalized cron expression that runs at most every {@link MIN_SCHEDULE_GAP_MINUTES}. */
function validCron(value: unknown) {
  const cron = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  let gap: number;
  try {
    gap = cronMinGapMinutes(cron);
  } catch {
    throw new OneError(
      "invalid_schedule",
      'The schedule must be a five-field cron expression: minute, hour, day of month, month, day of week (for example "0 7 * * 1-5").',
    );
  }
  if (gap < MIN_SCHEDULE_GAP_MINUTES) {
    throw new OneError(
      "invalid_schedule",
      `A schedule can run at most every ${MIN_SCHEDULE_GAP_MINUTES} minutes.`,
    );
  }
  return cron;
}

function firstRun(cron: string, timezone: string, enabled: boolean) {
  if (!enabled) return null;
  try {
    return nextCron(cron, timezone);
  } catch {
    // Valid fields that never meet, such as 30 February.
    throw new OneError("invalid_schedule", "This schedule would never run.");
  }
}

export async function createSchedule(
  userId: string,
  input: OneScheduleInput,
  locale: Locale,
): Promise<OneSchedule> {
  const name = text(input.name, "a name", MAX_NAME_LENGTH);
  const instructions = text(input.instructions, "instructions", MAX_INSTRUCTIONS_LENGTH);
  const cron = validCron(input.cron);
  const timezone = validTimezone(input.timezone ?? (await loadAgent(userId)).timezone);
  const enabled = input.enabled ?? true;
  const nextRunAt = firstRun(cron, timezone, enabled);
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(oneSchedules)
    .where(eq(oneSchedules.userId, userId));
  if (count >= MAX_SCHEDULES) {
    throw new OneError(
      "invalid_schedule",
      `An account can have at most ${MAX_SCHEDULES} schedules. Delete one first.`,
    );
  }
  const [row] = await db
    .insert(oneSchedules)
    .values({
      id: createId("sch"),
      userId,
      name,
      instructions,
      cron,
      timezone,
      enabled,
      locale,
      nextRunAt,
    })
    .returning();
  return toSchedule(row);
}

export async function updateSchedule(
  userId: string,
  id: string,
  patch: Partial<OneScheduleInput>,
  locale: Locale,
): Promise<OneSchedule> {
  const current = await scheduleRow(userId, id);
  const cron = patch.cron === undefined ? current.cron : validCron(patch.cron);
  const timezone = patch.timezone === undefined ? current.timezone : validTimezone(patch.timezone);
  const enabled = patch.enabled ?? current.enabled;
  const timingChanged =
    cron !== current.cron || timezone !== current.timezone || enabled !== current.enabled;
  const [row] = await db
    .update(oneSchedules)
    .set({
      name: patch.name === undefined ? current.name : text(patch.name, "a name", MAX_NAME_LENGTH),
      instructions:
        patch.instructions === undefined
          ? current.instructions
          : text(patch.instructions, "instructions", MAX_INSTRUCTIONS_LENGTH),
      cron,
      timezone,
      enabled,
      locale,
      // A task queued for the version before this edit is skipped when it is claimed.
      revision: sql`${oneSchedules.revision} + 1`,
      ...(timingChanged ? { nextRunAt: firstRun(cron, timezone, enabled) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(oneSchedules.userId, userId), eq(oneSchedules.id, id)))
    .returning();
  if (!row) throw new OneError("not_found", "Schedule not found.");
  return toSchedule(row);
}

export async function deleteSchedule(userId: string, id: string): Promise<void> {
  const deleted = await db
    .delete(oneSchedules)
    .where(and(eq(oneSchedules.userId, userId), eq(oneSchedules.id, id)))
    .returning({ id: oneSchedules.id });
  if (deleted.length === 0) throw new OneError("not_found", "Schedule not found.");
  await cancelTasksOfSchedule(userId, id);
}

/** Queue a task for `schedule`; `slot` names the run so the same one is queued once. */
export function enqueueScheduleRun(
  schedule: ScheduleRow,
  slot: string,
  database?: Parameters<typeof enqueueTask>[1],
) {
  return enqueueTask(
    {
      userId: schedule.userId,
      scheduleId: schedule.id,
      title: schedule.name,
      input: {
        name: schedule.name,
        instructions: schedule.instructions,
        revision: schedule.revision,
        locale: schedule.locale === "ja" ? "ja" : "en",
      },
      idempotencyKey: `${schedule.id}:${slot}`,
    },
    database,
  );
}

/**
 * Run a schedule now, whether or not it is enabled. The scheduler picks the task up at its
 * next tick. While a run of the schedule is still queued or running, that task is returned
 * instead of queuing another.
 */
export async function runScheduleNow(userId: string, id: string): Promise<OneTask> {
  const schedule = await scheduleRow(userId, id);
  const active = await activeTaskOfSchedule(userId, id);
  if (active) return toTask(active);
  const { task } = await enqueueScheduleRun(schedule, `manual:${Date.now()}`);
  return toTask(task);
}
