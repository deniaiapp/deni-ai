import { describe, expect, test } from "vitest";

import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  MAX_SCHEDULES,
  runScheduleNow,
  updateSchedule,
} from "../src/schedules";
import { updateSettings } from "../src/state";
import { listTasks } from "../src/tasks";
import { rows, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

const briefing = { name: "Morning briefing", instructions: "Summarize my day.", cron: "0 7 * * *" };

describe("createSchedule", () => {
  test("saves the schedule with its next run in the account's time zone", async () => {
    await updateSettings("alice", { timezone: "Asia/Tokyo" });
    const schedule = await createSchedule("alice", briefing, "ja");

    expect(schedule).toMatchObject({ ...briefing, timezone: "Asia/Tokyo", enabled: true });
    // 07:00 in Tokyo is 22:00 UTC.
    expect(new Date(schedule.nextRunAt!).getUTCHours()).toBe(22);
    expect(new Date(schedule.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
    const [row] = await rows<{ locale: string }>(testDb, `SELECT locale FROM one_schedules`);
    expect(row.locale).toBe("ja");
  });

  test("a disabled schedule has no next run", async () => {
    const schedule = await createSchedule("alice", { ...briefing, enabled: false }, "en");
    expect(schedule.nextRunAt).toBeNull();
  });

  test.each([
    ["a missing name", { ...briefing, name: "  " }],
    ["missing instructions", { ...briefing, instructions: "" }],
    ["a name that is too long", { ...briefing, name: "x".repeat(81) }],
    ["a cron with four fields", { ...briefing, cron: "0 7 * *" }],
    ["a cron out of range", { ...briefing, cron: "0 25 * * *" }],
    ["a cron that fires every five minutes", { ...briefing, cron: "*/5 * * * *" }],
    ["a cron that fires every minute", { ...briefing, cron: "* * * * *" }],
    ["a date that never comes", { ...briefing, cron: "0 0 30 2 *" }],
  ])("refuses %s as invalid_schedule", async (_label, input) => {
    await expect(createSchedule("alice", input, "en")).rejects.toMatchObject({
      name: "OneError",
      code: "invalid_schedule",
      status: 400,
    });
    expect(await listSchedules("alice")).toEqual([]);
  });

  test("every fifteen minutes is allowed", async () => {
    const schedule = await createSchedule("alice", { ...briefing, cron: "*/15 * * * *" }, "en");
    expect(schedule.cron).toBe("*/15 * * * *");
  });

  test("refuses an unknown time zone as invalid_timezone", async () => {
    await expect(
      createSchedule("alice", { ...briefing, timezone: "Mars/Olympus" }, "en"),
    ).rejects.toMatchObject({ code: "invalid_timezone" });
    await expect(updateSettings("alice", { timezone: "Nowhere" })).rejects.toMatchObject({
      code: "invalid_timezone",
    });
  });

  test("an account has at most twenty schedules", async () => {
    for (let index = 0; index < MAX_SCHEDULES; index++) {
      await createSchedule("alice", { ...briefing, name: `Schedule ${index}` }, "en");
    }
    await expect(createSchedule("alice", briefing, "en")).rejects.toMatchObject({
      code: "invalid_schedule",
    });
    // The cap is per account.
    await expect(createSchedule("bob", briefing, "en")).resolves.toMatchObject(briefing);
  });
});

describe("updateSchedule", () => {
  test("validates the patch, moves the next run and bumps the revision", async () => {
    const schedule = await createSchedule("alice", { ...briefing, timezone: "UTC" }, "en");

    await expect(
      updateSchedule("alice", schedule.id, { cron: "nonsense" }, "en"),
    ).rejects.toMatchObject({ code: "invalid_schedule" });

    const updated = await updateSchedule("alice", schedule.id, { cron: "30 18 * * *" }, "en");
    expect(new Date(updated.nextRunAt!).toISOString()).toMatch(/T18:30:00\.000Z$/);

    const paused = await updateSchedule("alice", schedule.id, { enabled: false }, "en");
    expect(paused).toMatchObject({ enabled: false, nextRunAt: null, cron: "30 18 * * *" });
    const [row] = await rows<{ revision: number }>(testDb, `SELECT revision FROM one_schedules`);
    expect(row.revision).toBe(2);
  });

  test("an unknown schedule is not_found", async () => {
    await expect(updateSchedule("alice", "sch_missing", { name: "x" }, "en")).rejects.toMatchObject(
      { code: "not_found", status: 404 },
    );
    await expect(deleteSchedule("alice", "sch_missing")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("runScheduleNow", () => {
  test("queues one task and returns it again while it has not ended", async () => {
    const schedule = await createSchedule("alice", briefing, "en");

    const task = await runScheduleNow("alice", schedule.id);
    expect(task).toMatchObject({
      kind: "schedule",
      status: "queued",
      title: "Morning briefing",
      scheduleId: schedule.id,
    });
    expect((await runScheduleNow("alice", schedule.id)).id).toBe(task.id);
    expect(await listTasks("alice")).toHaveLength(1);
  });

  test("deleting the schedule cancels its queued task", async () => {
    const schedule = await createSchedule("alice", briefing, "en");
    const task = await runScheduleNow("alice", schedule.id);

    await deleteSchedule("alice", schedule.id);

    expect(await listSchedules("alice")).toEqual([]);
    expect(await listTasks("alice")).toMatchObject([{ id: task.id, status: "cancelled" }]);
  });
});
