import { expect, test } from "vitest";

import {
  cancelTask,
  claimTasks,
  enqueueTask,
  finishTask,
  heartbeatTask,
  listTasks,
  recoverExpiredTasks,
  TASK_LEASE_MS,
} from "../src/tasks";
import { rows, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

const input = { name: "Briefing", instructions: "Do it.", revision: 0, locale: "en" as const };

function enqueue(userId: string, slot: string) {
  return enqueueTask({
    userId,
    scheduleId: "sch_1",
    title: "Briefing",
    input,
    idempotencyKey: `sch_1:${slot}`,
  });
}

test("a schedule slot is queued once, whoever queues it again", async () => {
  const first = await enqueue("alice", "2026-12-16T07:00:00.000Z");
  const second = await enqueue("alice", "2026-12-16T07:00:00.000Z");
  const other = await enqueue("alice", "2026-12-17T07:00:00.000Z");

  expect(first.created).toBe(true);
  expect(second).toMatchObject({ created: false, task: { id: first.task.id } });
  expect(other.created).toBe(true);
  expect(await listTasks("alice")).toHaveLength(2);
  // The key is per account: another account's same slot is its own task.
  expect((await enqueue("bob", "2026-12-16T07:00:00.000Z")).created).toBe(true);
});

test("a task is claimed by exactly one worker, oldest first", async () => {
  const one = await enqueue("alice", "1");
  const two = await enqueue("alice", "2");
  const three = await enqueue("bob", "3");

  const [a, b] = await Promise.all([
    claimTasks(2, { workerId: "worker-a" }),
    claimTasks(2, { workerId: "worker-b" }),
  ]);

  const claimed = [...a, ...b].map((task) => task.id);
  expect(new Set(claimed).size).toBe(claimed.length);
  expect(claimed.sort()).toEqual([one.task.id, two.task.id, three.task.id].sort());
  expect(a.every((task) => task.status === "running" && task.lockedBy === "worker-a")).toBe(true);
  expect(await claimTasks(5, { workerId: "worker-c" })).toEqual([]);
  expect(await claimTasks(0)).toEqual([]);
});

test("only the lease owner renews or finishes a task", async () => {
  const { task } = await enqueue("alice", "1");
  await claimTasks(1, { workerId: "worker-a" });

  expect(await heartbeatTask(task.id, { workerId: "worker-b" })).toEqual({
    alive: false,
    cancelRequested: false,
  });
  expect(
    await finishTask(task.id, { status: "completed", result: "x" }, { workerId: "worker-b" }),
  ).toBeNull();

  expect(await heartbeatTask(task.id, { workerId: "worker-a" })).toMatchObject({ alive: true });
  const finished = await finishTask(
    task.id,
    { status: "completed", result: "Done." },
    { workerId: "worker-a" },
  );
  expect(finished).toMatchObject({ status: "completed", result: "Done.", lockedBy: null });
  // A finished task cannot be finished again.
  expect(
    await finishTask(task.id, { status: "failed", error: "late" }, { workerId: "worker-a" }),
  ).toBeNull();
});

test("a lease that runs out marks the task interrupted and it is not run again", async () => {
  const { task } = await enqueue("alice", "1");
  const claimedAt = new Date(Date.now() - TASK_LEASE_MS - 1_000);
  await claimTasks(1, { workerId: "worker-a", at: claimedAt });

  // A heartbeat in time would have kept it.
  expect(await recoverExpiredTasks(new Date(claimedAt.getTime() + 1_000))).toEqual([]);
  const recovered = await recoverExpiredTasks();

  expect(recovered).toMatchObject([{ id: task.id, status: "interrupted" }]);
  expect(recovered[0].error).toContain("not run again");
  expect(await claimTasks(5, { workerId: "worker-b" })).toEqual([]);
  // The worker that lost the lease can no longer report a result.
  expect(
    await finishTask(task.id, { status: "completed", result: "late" }, { workerId: "worker-a" }),
  ).toBeNull();
  expect(await listTasks("alice")).toMatchObject([{ status: "interrupted", result: null }]);
});

test("cancelling a queued task ends it; a running one is flagged for its runner", async () => {
  const queued = await enqueue("alice", "1");
  expect(await cancelTask("alice", queued.task.id)).toMatchObject({ status: "cancelled" });
  expect(await claimTasks(5, { workerId: "worker-a" })).toEqual([]);

  const running = await enqueue("alice", "2");
  await claimTasks(1, { workerId: "worker-a" });
  expect(await cancelTask("alice", running.task.id)).toMatchObject({ status: "running" });
  expect(await heartbeatTask(running.task.id, { workerId: "worker-a" })).toEqual({
    alive: true,
    cancelRequested: true,
  });
  await finishTask(running.task.id, { status: "cancelled" }, { workerId: "worker-a" });

  // Cancelling a task that already ended changes nothing.
  expect(await cancelTask("alice", running.task.id)).toMatchObject({ status: "cancelled" });
  const statuses = await rows<{ status: string }>(testDb, `SELECT status FROM one_tasks`);
  expect(statuses.map((row) => row.status)).toEqual(["cancelled", "cancelled"]);
});

test("a task of another account cannot be cancelled", async () => {
  const { task } = await enqueue("alice", "1");
  await expect(cancelTask("bob", task.id)).rejects.toMatchObject({ code: "not_found" });
  expect(await listTasks("alice")).toMatchObject([{ status: "queued" }]);
  expect(await listTasks("bob")).toEqual([]);
});
