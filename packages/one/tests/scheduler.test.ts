import { expect, test } from "vitest";

import { BACKGROUND_DENIAL } from "../src/agent";
import { listMessages } from "../src/conversation";
import { addMemory } from "../src/memories";
import { idle, startScheduler, tick } from "../src/scheduler";
import { createSchedule, listSchedules, runScheduleNow, updateSchedule } from "../src/schedules";
import { getState } from "../src/state";
import { cancelTask, listTasks } from "../src/tasks";
import { configureOneForTest, fakeSandbox, mockModel, mockTextModel } from "../src/testing";
import { rows, spendPool, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

const briefing = {
  name: "Morning briefing",
  instructions: "Summarize what is on today.",
  cron: "0 7 * * *",
  timezone: "UTC",
};

/** Make the schedule due, as if its time had just passed. */
async function makeDue(scheduleId: string, at = "2026-12-16T07:00:00Z") {
  await testDb.pglite.query(`UPDATE one_schedules SET next_run_at = $2 WHERE id = $1`, [
    scheduleId,
    at,
  ]);
}

async function runTick() {
  const result = await tick();
  await idle();
  return result;
}

test("a due schedule runs once and its reply lands in the conversation", async () => {
  const model = mockTextModel("Three meetings today.\nThe first is at 9.");
  configureOneForTest(testDb, { languageModel: () => model });
  await addMemory("alice", "Prefers short briefings");
  const schedule = await createSchedule("alice", briefing, "en");
  await makeDue(schedule.id);

  expect(await runTick()).toEqual({ recovered: 0, due: 1, started: 1 });

  const [task] = await listTasks("alice");
  expect(task).toMatchObject({
    status: "completed",
    title: "Morning briefing",
    scheduleId: schedule.id,
    result: "Three meetings today.",
    error: null,
  });
  expect(await listMessages("alice")).toMatchObject([
    {
      id: `${task.id}_reply`,
      role: "assistant",
      parts: [{ type: "text", text: "Three meetings today.\nThe first is at 9." }],
      metadata: { schedule: { id: schedule.id, name: "Morning briefing" }, taskId: task.id },
    },
  ]);
  const state = await getState("alice");
  expect(state.unread).toBe(true);
  expect(state.schedules[0].lastRunAt).not.toBeNull();
  expect(state.schedules[0].lastError).toBeNull();
  expect(new Date(state.schedules[0].nextRunAt!).getTime()).toBeGreaterThan(Date.now());

  // The run was told what it is, what One remembers, and the task itself.
  const call = JSON.stringify(model.doGenerateCalls[0].prompt);
  expect(call).toContain("Morning briefing");
  expect(call).toContain("Prefers short briefings");
  expect(call).toContain("Summarize what is on today.");

  // The model call was charged to the shared pool as Deni One.
  expect(
    await rows(testDb, `SELECT product, unit FROM product_usage WHERE user_id = 'alice'`),
  ).toEqual([{ product: "one", unit: "units" }]);

  // The slot has been used: nothing is due and nothing runs again.
  expect(await runTick()).toEqual({ recovered: 0, due: 0, started: 0 });
  expect(await listMessages("alice")).toHaveLength(1);
  // Another account sees none of it.
  expect(await listMessages("bob")).toEqual([]);
  expect((await getState("bob")).unread).toBe(false);
});

test("a background run cannot run what needs approval and says so instead", async () => {
  const sandbox = fakeSandbox();
  const model = mockModel([
    { tool: "runCommand", input: { command: "rm -rf reports" } },
    "I wanted to delete the reports folder; ask me in the conversation.",
  ]);
  configureOneForTest(testDb, { languageModel: () => model, sandbox: sandbox.provider });
  const schedule = await createSchedule("alice", briefing, "en");
  await runScheduleNow("alice", schedule.id);

  await runTick();

  expect(sandbox.log.commands).toEqual([]);
  expect(sandbox.log.created).toBe(0);
  // The refusal came back to the model as the tool's result.
  expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(BACKGROUND_DENIAL);
  expect(await listTasks("alice")).toMatchObject([{ status: "completed" }]);
  expect(await listMessages("alice")).toMatchObject([
    { parts: [{ text: "I wanted to delete the reports folder; ask me in the conversation." }] },
  ]);
});

test("a background run still uses tools that need no approval", async () => {
  const sandbox = fakeSandbox();
  const model = mockModel([
    { tool: "remember", input: { text: "Stand-up moved to 10:00" } },
    { tool: "writeFile", input: { path: "notes/today.md", content: "# Today" } },
    "Saved.",
  ]);
  configureOneForTest(testDb, { languageModel: () => model, sandbox: sandbox.provider });
  const schedule = await createSchedule("alice", briefing, "en");
  await runScheduleNow("alice", schedule.id);

  await runTick();

  expect((await getState("alice")).memories).toMatchObject([{ text: "Stand-up moved to 10:00" }]);
  // A new file needs no approval; the sandbox is paused again once the run is over.
  expect(sandbox.files.get("/workspace/notes/today.md")).toBe("# Today");
  expect(sandbox.log.paused).toBe(1);
  expect((await getState("alice")).computer.status).toBe("paused");
});

test("an account whose pool is spent fails the task with a clear error instead of running", async () => {
  const model = mockTextModel("never");
  configureOneForTest(testDb, { languageModel: () => model });
  const schedule = await createSchedule("alice", briefing, "en");
  await makeDue(schedule.id);
  await spendPool(testDb, "alice");

  await runTick();

  expect(model.doGenerateCalls).toHaveLength(0);
  const [task] = await listTasks("alice");
  expect(task.status).toBe("failed");
  expect(task.error).toContain("usage is used up");
  expect((await listSchedules("alice"))[0].lastError).toContain("usage is used up");
  expect(await listMessages("alice")).toEqual([]);
  expect((await getState("alice")).unread).toBe(false);
});

test("a task queued for an older version of the schedule is skipped", async () => {
  const model = mockTextModel("never");
  configureOneForTest(testDb, { languageModel: () => model });
  const schedule = await createSchedule("alice", briefing, "en");
  await runScheduleNow("alice", schedule.id);
  await updateSchedule("alice", schedule.id, { instructions: "Something else." }, "en");

  await runTick();

  expect(model.doGenerateCalls).toHaveLength(0);
  expect(await listTasks("alice")).toMatchObject([{ status: "cancelled" }]);
});

test("a run cancelled while it works stops before its next step and posts nothing", async () => {
  const model = mockModel([{ tool: "listSchedules", input: {} }, "never sent"], {
    onCall: async (call) => {
      if (call !== 0) return;
      const [task] = await listTasks("alice");
      await cancelTask("alice", task.id);
    },
  });
  configureOneForTest(testDb, { languageModel: () => model });
  const schedule = await createSchedule("alice", briefing, "en");
  await runScheduleNow("alice", schedule.id);

  await runTick();

  expect(model.doGenerateCalls).toHaveLength(1);
  expect(await listTasks("alice")).toMatchObject([{ status: "cancelled" }]);
  expect(await listMessages("alice")).toEqual([]);
});

test("a failing model call fails the task and is kept on the schedule", async () => {
  const model = mockModel("unused", {
    onCall: () => {
      throw new Error("The provider is down");
    },
  });
  configureOneForTest(testDb, { languageModel: () => model });
  const schedule = await createSchedule("alice", briefing, "en");
  await runScheduleNow("alice", schedule.id);

  await runTick();

  expect(await listTasks("alice")).toMatchObject([
    { status: "failed", error: "The provider is down" },
  ]);
  expect((await listSchedules("alice"))[0].lastError).toBe("The provider is down");
});

test("the scheduler runs on its own and its stop function waits for running tasks", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const modelCalled = new Promise<void>((resolve) => {
    started = resolve;
  });
  const model = mockTextModel("Done.", {
    onCall: async () => {
      started();
      await gate;
    },
  });
  configureOneForTest(testDb, { languageModel: () => model });
  const schedule = await createSchedule("alice", briefing, "en");
  await makeDue(schedule.id);

  const stop = startScheduler({ intervalMs: 20 });
  await modelCalled;
  let stopped = false;
  const stopping = stop().then(() => {
    stopped = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(stopped).toBe(false);
  release();
  await stopping;

  expect(await listTasks("alice")).toMatchObject([{ status: "completed", result: "Done." }]);
});
