import { expect, test } from "vitest";

import { buildInstructions, createTools } from "../src/agent";
import { ONE_TOOLS } from "../src/contract";
import {
  addMemory,
  forgetMemories,
  listMemories,
  MAX_MEMORIES,
  MAX_MEMORY_LENGTH,
} from "../src/memories";
import { useOneTestDb } from "./helpers";

useOneTestDb();

const all = { llm: true, webSearch: true, computer: true };
const call = { toolCallId: "call", messages: [] } as never;

test("remembers facts in order and forgets them by id", async () => {
  const tea = await addMemory("alice", "  Drinks   oolong tea ");
  const city = await addMemory("alice", "Lives in Osaka");
  expect(tea.text).toBe("Drinks oolong tea");
  expect((await listMemories("alice")).map((memory) => memory.text)).toEqual([
    "Drinks oolong tea",
    "Lives in Osaka",
  ]);

  const left = await forgetMemories("alice", [tea.id, "mem_unknown"]);
  expect(left).toMatchObject([{ id: city.id, text: "Lives in Osaka" }]);
});

test("memory is capped in length and count", async () => {
  await expect(addMemory("alice", "   ")).rejects.toMatchObject({ code: "invalid_request" });
  await expect(addMemory("alice", "x".repeat(MAX_MEMORY_LENGTH + 1))).rejects.toMatchObject({
    code: "invalid_request",
  });
  for (let index = 0; index < MAX_MEMORIES; index++) await addMemory("alice", `Fact ${index}`);
  await expect(addMemory("alice", "One too many")).rejects.toThrow("Memory is full");
  // Another account has its own memory.
  await expect(addMemory("bob", "Fits")).resolves.toMatchObject({ text: "Fits" });
});

test("the remember and forget tools write the account's memory", async () => {
  const tools = createTools({ userId: "alice", locale: "en" }, all);

  const saved = await tools.remember.execute!({ text: "Allergic to peanuts" }, call);
  expect(await listMemories("alice")).toMatchObject([{ text: "Allergic to peanuts" }]);

  const id = (saved as { id: string }).id;
  expect(await tools.forget.execute!({ id }, call)).toEqual({ remaining: 0 });
  expect(await listMemories("alice")).toEqual([]);
  expect(await listMemories("bob")).toEqual([]);
});

test("the instructions carry the memory, the saved instructions and the local time", () => {
  const instructions = buildInstructions({
    agent: { timezone: "Asia/Tokyo", instructions: "Always answer in bullet points." },
    memories: [{ id: "mem_1", text: "Drinks oolong tea", createdAt: "2026-12-01T00:00:00Z" }],
    summary: "Earlier we planned a trip to Kyoto.",
    capabilities: all,
    locale: "ja",
    now: new Date("2026-12-16T22:30:00Z"),
  });

  expect(instructions).toContain("Drinks oolong tea (id: mem_1)");
  expect(instructions).toContain("Always answer in bullet points.");
  expect(instructions).toContain("Earlier we planned a trip to Kyoto.");
  // 22:30 UTC on Wednesday is 07:30 on Thursday in Tokyo.
  expect(instructions).toContain("Thursday");
  expect(instructions).toContain("07:30 (Asia/Tokyo)");
  expect(instructions).not.toContain("in the background");
});

test("tools whose capability is off are not offered", () => {
  const context = { userId: "alice", locale: "en" as const };
  expect(Object.keys(createTools(context, all)).sort()).toEqual([...ONE_TOOLS].sort());

  const bare = Object.keys(createTools(context, { llm: true, webSearch: false, computer: false }));
  for (const name of ["webSearch", "runCommand", "listFiles", "readFile", "writeFile"]) {
    expect(bare).not.toContain(name);
  }
  expect(bare).toEqual(
    expect.arrayContaining(["remember", "forget", "createSchedule", "listApps", "callApp"]),
  );
});
