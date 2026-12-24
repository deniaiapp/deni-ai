import { expect, test } from "vitest";

import { deleteAccountData } from "../src/account";
import { toolApproval } from "../src/agent";
import {
  getComputer,
  listFiles,
  readWorkspaceBytes,
  readWorkspaceFile,
  runCommand,
  stopComputer,
  workspacePath,
  writeWorkspaceFile,
} from "../src/computer";
import { oneCapabilities } from "../src/runtime";
import { getState } from "../src/state";
import { configureOneForTest, fakeSandbox, seedTestUser } from "../src/testing";
import { rows, spendPool, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

/** Sandboxes stay open in the process between tests, so every test has its own account. */
let accounts = 0;
async function account() {
  const id = `user${++accounts}`;
  await seedTestUser(testDb.pglite, id);
  return id;
}

function withSandbox(config: { computerUsdPerHour?: number } = {}) {
  const sandbox = fakeSandbox();
  configureOneForTest(testDb, { sandbox: sandbox.provider, config });
  return sandbox;
}

test("workspace paths stay inside the workspace", () => {
  expect(workspacePath("reports/q3.md")).toEqual({
    absolute: "/workspace/reports/q3.md",
    relative: "reports/q3.md",
  });
  expect(workspacePath("/workspace/a/../b.txt").absolute).toBe("/workspace/b.txt");
  expect(workspacePath("./a//b/").relative).toBe("a/b");
  expect(workspacePath("").absolute).toBe("/workspace");

  for (const path of [
    "../etc/passwd",
    "a/../../etc/passwd",
    "/etc/passwd",
    "/workspace/../etc/passwd",
    "/workspaces/other",
    "..\\..\\secrets",
    "a\0b",
  ]) {
    expect(() => workspacePath(path), path).toThrow("outside the workspace");
  }
});

test("reading outside the workspace is refused before the sandbox is touched", async () => {
  const sandbox = withSandbox();
  const user = await account();

  for (const read of [readWorkspaceFile, readWorkspaceBytes]) {
    await expect(read(user, "../../etc/passwd")).rejects.toMatchObject({
      name: "OneError",
      code: "file_unavailable",
    });
    await expect(read(user, "/etc/shadow")).rejects.toMatchObject({ code: "file_unavailable" });
  }
  await expect(writeWorkspaceFile(user, "../evil.sh", "x")).rejects.toMatchObject({
    code: "file_unavailable",
  });
  await expect(listFiles(user, "..")).rejects.toMatchObject({ code: "file_unavailable" });
  expect(sandbox.log.created).toBe(0);
});

test("files are written, listed and read back; a missing file is file_unavailable", async () => {
  withSandbox();
  const user = await account();

  expect(await writeWorkspaceFile(user, "reports/q3.md", "# Q3")).toEqual({
    path: "reports/q3.md",
    bytes: 4,
  });
  await writeWorkspaceFile(user, "/workspace/todo.txt", "buy tea");

  expect(await readWorkspaceFile(user, "reports/q3.md")).toEqual({
    path: "reports/q3.md",
    content: "# Q3",
  });
  expect(new TextDecoder().decode((await readWorkspaceBytes(user, "todo.txt")).data)).toBe(
    "buy tea",
  );
  expect(await listFiles(user)).toEqual([
    { path: "reports/q3.md", name: "q3.md", type: "file", size: 4 },
    { path: "todo.txt", name: "todo.txt", type: "file", size: 7 },
  ]);
  await expect(readWorkspaceFile(user, "nope.txt")).rejects.toMatchObject({
    code: "file_unavailable",
    status: 404,
  });
});

test("a command runs in the workspace, is kept in the history and its time is charged", async () => {
  // An absurd hourly rate, so the milliseconds of a test are a visible cost.
  const sandbox = withSandbox({ computerUsdPerHour: 3_600_000 });
  const user = await account();

  const result = await runCommand(user, "echo hi");
  await new Promise((resolve) => setTimeout(resolve, 15));
  for (let index = 0; index < 25; index++) await runCommand(user, `step ${index}`);

  expect(result).toEqual({ exitCode: 0, output: "ran: echo hi" });
  expect(sandbox.log.created).toBe(1);
  const { computer } = await getComputer(user);
  expect(computer.status).toBe("running");
  // Only the last twenty commands are kept.
  expect(computer.commands).toHaveLength(20);
  expect(computer.commands.at(-1)).toMatchObject({ command: "step 24", exitCode: 0 });
  const usage = await rows<{ product: string; metric: string; unit: string; used: string }>(
    testDb,
    `SELECT product, metric, unit, used FROM product_usage WHERE user_id = $1`,
    [user],
  );
  expect(usage).toMatchObject([{ product: "one", metric: "computer", unit: "usd_micros" }]);
  expect(Number(usage[0].used)).toBeGreaterThan(0);
  await stopComputer(user);
});

test("stopping pauses the sandbox and the next use resumes it with its files", async () => {
  const sandbox = withSandbox();
  const user = await account();
  expect((await getComputer(user, { files: true })).files).toEqual([]);
  expect((await getComputer(user)).computer.status).toBe("off");
  expect(sandbox.log.created).toBe(0);

  await writeWorkspaceFile(user, "keep.txt", "still here");
  expect(await stopComputer(user)).toMatchObject({ status: "paused" });
  expect(sandbox.log.paused).toBe(1);

  const { computer, files } = await getComputer(user, { files: true });
  expect(files).toMatchObject([{ path: "keep.txt" }]);
  expect(computer.status).toBe("running");
  expect(sandbox.log).toMatchObject({ created: 1, connected: 1 });
  await stopComputer(user);
});

test("the computer does not start once the pool is spent", async () => {
  const sandbox = withSandbox();
  const user = await account();
  await spendPool(testDb, user);

  await expect(runCommand(user, "ls")).rejects.toMatchObject({ code: "usage_limit", status: 402 });
  expect(sandbox.log.created).toBe(0);
});

test("without a sandbox provider the computer is off", async () => {
  configureOneForTest(testDb);
  const user = await account();

  expect(oneCapabilities().computer).toBe(false);
  expect((await getState(user)).computer).toEqual({ status: "off", commands: [] });
  await expect(runCommand(user, "ls")).rejects.toMatchObject({ code: "computer_unavailable" });
});

test("replacing a file and running a command need approval; a new file does not", async () => {
  withSandbox();
  const user = await account();
  await writeWorkspaceFile(user, "notes.md", "v1");

  const watched = toolApproval({ userId: user, background: false });
  expect(await watched.writeFile({ path: "notes.md" })).toBe("user-approval");
  expect(await watched.writeFile({ path: "new.md" })).toBe("not-applicable");
  expect(watched.runCommand()).toBe("user-approval");
  expect(watched.deleteSchedule()).toBe("user-approval");

  const background = toolApproval({ userId: user, background: true });
  expect(await background.writeFile({ path: "notes.md" })).toMatchObject({ type: "denied" });
  expect(await background.writeFile({ path: "new.md" })).toBe("not-applicable");
  expect(background.runCommand()).toMatchObject({ type: "denied" });
  expect(background.deleteSchedule()).toMatchObject({ type: "denied" });
  await stopComputer(user);
});

test("deleting the account's data removes its sandbox", async () => {
  const sandbox = withSandbox();
  const user = await account();
  await writeWorkspaceFile(user, "a.txt", "a");

  await deleteAccountData(user);

  expect(sandbox.log.killed).toBe(1);
  expect((await getState(user)).computer.status).toBe("off");
  // An account that never used One has nothing to remove, and no row is created for it.
  const other = await account();
  await deleteAccountData(other);
  expect(sandbox.log.killed).toBe(1);
  expect(await rows(testDb, `SELECT 1 FROM one_agents WHERE user_id = $1`, [other])).toEqual([]);
});
