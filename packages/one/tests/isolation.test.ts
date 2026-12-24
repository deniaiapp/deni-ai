import { expect, test } from "vitest";

import { handleChat } from "../src/chat";
import { addConnection, listConnections, updateConnection } from "../src/connections";
import { listMessages, resetConversation } from "../src/conversation";
import { addMemory, forgetMemories } from "../src/memories";
import { createSchedule, deleteSchedule, runScheduleNow, updateSchedule } from "../src/schedules";
import { getState, updateSettings } from "../src/state";
import { cancelTask } from "../src/tasks";
import { configureOneForTest, mockTextModel } from "../src/testing";
import { rows, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

const ONE_TABLES = [
  "one_agents",
  "one_messages",
  "one_memories",
  "one_schedules",
  "one_tasks",
  "one_connections",
];

async function say(userId: string, text: string) {
  const response = await handleChat(
    new Request("http://localhost/api/one/chat", {
      method: "POST",
      body: JSON.stringify({
        messages: [{ id: "u1", role: "user", parts: [{ type: "text", text }] }],
      }),
    }),
    { userId, locale: "en" },
  );
  await response.text();
}

/** Give `userId` one of everything. */
async function populate(userId: string) {
  await updateSettings(userId, { timezone: "Asia/Tokyo", instructions: `Notes of ${userId}` });
  await say(userId, `Hello from ${userId}`);
  const memory = await addMemory(userId, `Memory of ${userId}`);
  const schedule = await createSchedule(
    userId,
    { name: `Briefing of ${userId}`, instructions: "Brief me.", cron: "0 7 * * *" },
    "en",
  );
  const task = await runScheduleNow(userId, schedule.id);
  const { connection } = await addConnection(
    userId,
    { name: "Internal", url: "https://93.184.216.34/mcp", secret: `token-of-${userId}` },
    "https://deniai.app",
  );
  return { memory, schedule, task, connection };
}

test("an account only ever sees and changes its own data", async () => {
  configureOneForTest(testDb, { languageModel: () => mockTextModel("Hi.") });
  const alice = await populate("alice");
  const bob = await populate("bob");

  // The same message id and app name in two accounts are two rows.
  const state = await getState("alice");
  expect(state).toMatchObject({ timezone: "Asia/Tokyo", instructions: "Notes of alice" });
  expect(state.memories.map((memory) => memory.text)).toEqual(["Memory of alice"]);
  expect(state.schedules.map((schedule) => schedule.name)).toEqual(["Briefing of alice"]);
  expect(state.tasks.map((task) => task.id)).toEqual([alice.task.id]);
  expect(JSON.stringify(await listMessages("alice"))).not.toContain("bob");
  expect((await listConnections("alice")).map((connection) => connection.id)).toEqual([
    alice.connection.id,
  ]);

  // Ids of another account are not found, and nothing of it changes.
  const notFound = { code: "not_found" };
  await expect(updateSchedule("alice", bob.schedule.id, { name: "x" }, "en")).rejects.toMatchObject(
    notFound,
  );
  await expect(deleteSchedule("alice", bob.schedule.id)).rejects.toMatchObject(notFound);
  await expect(runScheduleNow("alice", bob.schedule.id)).rejects.toMatchObject(notFound);
  await expect(cancelTask("alice", bob.task.id)).rejects.toMatchObject(notFound);
  await expect(
    updateConnection("alice", bob.connection.id, { enabled: false }),
  ).rejects.toMatchObject(notFound);
  expect((await forgetMemories("alice", [bob.memory.id])).map((memory) => memory.id)).toEqual([
    alice.memory.id,
  ]);
  await resetConversation("alice", { clear: true });

  const other = await getState("bob");
  expect(other.memories).toMatchObject([{ id: bob.memory.id }]);
  expect(other.schedules).toMatchObject([{ id: bob.schedule.id, name: "Briefing of bob" }]);
  expect(other.tasks).toMatchObject([{ id: bob.task.id, status: "queued" }]);
  expect(await listConnections("bob")).toMatchObject([{ enabled: true }]);
  expect(await listMessages("bob")).toHaveLength(2);
  expect(await listMessages("alice")).toEqual([]);
});

test("deleting the user removes every row of the account and nobody else's", async () => {
  configureOneForTest(testDb, { languageModel: () => mockTextModel("Hi.") });
  await populate("alice");
  await populate("bob");

  await testDb.pglite.query(`DELETE FROM "user" WHERE id = 'alice'`);

  for (const table of ONE_TABLES) {
    const owners = await rows<{ user_id: string }>(testDb, `SELECT DISTINCT user_id FROM ${table}`);
    expect(owners, table).toEqual([{ user_id: "bob" }]);
  }
});
