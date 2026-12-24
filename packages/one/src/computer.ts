import { oneAgents } from "@deniai/db";
import { eq, sql } from "drizzle-orm";

import { loadAgent } from "./agent-store";
import type { OneCommand, OneComputer, OneFile } from "./contract";
import { OneError } from "./errors";
import { db, oneConfig, oneDeps, oneLogger } from "./runtime";
import { E2B_TIMEOUT_MS, e2bProvider } from "./sandbox-e2b";
import { assertUsageRemaining, recordComputerTime } from "./usage";

/**
 * The account's computer: one sandbox per account with a terminal and a `/workspace`
 * directory. It is created on first use, paused when idle and after background work, and
 * resumed later, so files persist between conversations. Wall-clock time while it runs is
 * charged to the shared pool at the deployment's hourly rate. The provider (E2B) sits
 * behind {@link SandboxProvider} so tests inject a fake and a deployment without a key
 * runs with the computer off.
 */

export type SandboxCommandResult = {
  /** Null when the command was stopped at its time limit. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type SandboxEntry = { path: string; type: "file" | "dir"; size: number | null };

/** A running sandbox. Paths are absolute inside it (`/workspace/...`). */
export interface SandboxHandle {
  readonly id: string;
  run(command: string, options: { cwd: string; timeoutMs: number }): Promise<SandboxCommandResult>;
  /** Everything under `path`, down to `depth` levels. */
  list(path: string, options: { depth: number }): Promise<SandboxEntry[]>;
  exists(path: string): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array>;
  /** Creates missing parent directories. */
  writeFile(path: string, data: string): Promise<void>;
  makeDir(path: string): Promise<void>;
}

export interface SandboxProvider {
  create(): Promise<SandboxHandle>;
  /** Resume a paused or running sandbox; throws when it no longer exists. */
  connect(sandboxId: string): Promise<SandboxHandle>;
  /** Stop the sandbox and keep its files. */
  pause(sandboxId: string): Promise<void>;
  /** Remove the sandbox and its files. */
  kill(sandboxId: string): Promise<void>;
}

const WORKSPACE = "/workspace";
/** Pause the sandbox this long after its last use in a conversation. */
const IDLE_MS = 3 * 60_000;
const COMMAND_TIMEOUT_MS = 120_000;
/** Command output the model sees, and what the activity list keeps of it. */
const OUTPUT_LIMIT = 20_000;
const HISTORY_OUTPUT_LIMIT = 2_000;
const HISTORY_LENGTH = 20;
const LIST_DEPTH = 4;
const LIST_LIMIT = 500;
const TEXT_FILE_LIMIT = 2 * 1024 * 1024;
const DOWNLOAD_LIMIT = 25 * 1024 * 1024;
const WRITE_LIMIT = 1024 * 1024;

/** What `one_agents.computer` holds. */
type ComputerState = {
  sandboxId: string | null;
  status: "off" | "running" | "paused";
  /** Until when running time has been charged (ISO); null while not running. */
  billedAt: string | null;
  commands: OneCommand[];
};

let e2b: { key: string; provider: SandboxProvider } | null = null;

/** The injected provider, the configured one (E2B), or null: the computer is off. */
function sandboxProvider(): SandboxProvider | null {
  const injected = oneDeps().sandbox;
  if (injected !== undefined) return injected;
  const key = oneConfig().e2bApiKey;
  if (!key) return null;
  if (e2b?.key !== key) e2b = { key, provider: e2bProvider(key) };
  return e2b.provider;
}

function requireProvider() {
  const provider = sandboxProvider();
  if (!provider) {
    throw new OneError("computer_unavailable", "The computer is not available on this server.");
  }
  return provider;
}

function stateOf(value: unknown): ComputerState {
  const stored = (value ?? {}) as Partial<ComputerState>;
  return {
    sandboxId: typeof stored.sandboxId === "string" ? stored.sandboxId : null,
    status: stored.status === "running" || stored.status === "paused" ? stored.status : "off",
    billedAt: typeof stored.billedAt === "string" ? stored.billedAt : null,
    commands: Array.isArray(stored.commands) ? stored.commands : [],
  };
}

async function readState(userId: string) {
  return stateOf((await loadAgent(userId)).computer);
}

/** Merge `patch` into the stored state in one statement, so writers do not undo each other. */
async function writeState(userId: string, patch: Partial<ComputerState>) {
  await db
    .update(oneAgents)
    .set({
      computer: sql`coalesce(${oneAgents.computer}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(oneAgents.userId, userId));
}

type Live = { handle: SandboxHandle; billedAt: number; idleTimer?: ReturnType<typeof setTimeout> };

/** The sandboxes this process holds open, and a queue per account so their use is serial. */
const live = new Map<string, Live>();
const queues = new Map<string, Promise<unknown>>();

function serialized<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(userId) ?? Promise.resolve()).catch(() => undefined).then(run);
  queues.set(userId, next);
  void next
    .catch(() => undefined)
    .finally(() => {
      if (queues.get(userId) === next) queues.delete(userId);
    });
  return next;
}

/** Charge the time since the last charge and move the mark. */
async function bill(userId: string, entry: Live) {
  const now = Date.now();
  const elapsed = now - entry.billedAt;
  entry.billedAt = now;
  await recordComputerTime(userId, elapsed);
  await writeState(userId, { billedAt: new Date(now).toISOString() });
}

/**
 * A sandbox another process (or this one before a restart) left running was never charged
 * for its last stretch. It ran at most until the provider paused it at its time limit.
 */
async function billOrphan(userId: string, state: ComputerState) {
  if (state.status !== "running" || !state.billedAt) return;
  const elapsed = Date.now() - new Date(state.billedAt).getTime();
  await recordComputerTime(userId, Math.min(Math.max(elapsed, 0), E2B_TIMEOUT_MS));
}

async function pauseLive(userId: string) {
  const entry = live.get(userId);
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  live.delete(userId);
  await bill(userId, entry);
  await writeState(userId, { status: "paused", billedAt: null });
  await requireProvider().pause(entry.handle.id);
}

function armIdleTimer(userId: string, entry: Live) {
  clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    void serialized(userId, () => pauseLive(userId)).catch((error) =>
      oneLogger().error("[one] pause idle computer", error),
    );
  }, IDLE_MS);
  // An idle sandbox must not keep the process alive; the provider pauses it on its own.
  entry.idleTimer.unref?.();
}

async function start(userId: string): Promise<Live> {
  const provider = requireProvider();
  // The computer spends the pool: it does not start once the pool is spent.
  await assertUsageRemaining(userId);
  const state = await readState(userId);
  await billOrphan(userId, state);
  let handle: SandboxHandle | null = null;
  if (state.sandboxId) {
    // A sandbox the provider no longer has (expired, removed) is replaced by a new one.
    handle = await provider.connect(state.sandboxId).catch(() => null);
  }
  try {
    if (!handle) {
      handle = await provider.create();
      await handle.makeDir(WORKSPACE);
    }
  } catch (error) {
    oneLogger().error("[one] start computer", error);
    throw new OneError("computer_unavailable", "The computer could not be started. Try again.");
  }
  const entry: Live = { handle, billedAt: Date.now() };
  live.set(userId, entry);
  await writeState(userId, {
    sandboxId: handle.id,
    status: "running",
    billedAt: new Date(entry.billedAt).toISOString(),
  });
  return entry;
}

/** Run `use` with the account's sandbox, starting or resuming it first. */
function withSandbox<T>(userId: string, use: (sandbox: SandboxHandle) => Promise<T>): Promise<T> {
  return serialized(userId, async () => {
    const entry = live.get(userId) ?? (await start(userId));
    clearTimeout(entry.idleTimer);
    try {
      return await use(entry.handle);
    } finally {
      await bill(userId, entry).catch((error) => oneLogger().error("[one] bill computer", error));
      armIdleTimer(userId, entry);
    }
  });
}

/**
 * A path inside the workspace, from what a person or the model wrote: relative
 * (`reports/q3.md`) or absolute under `/workspace`. Anything that would leave the
 * workspace is refused rather than clamped, so a wrong path is not silently another file.
 */
export function workspacePath(path: string): { absolute: string; relative: string } {
  const refused = () =>
    new OneError("file_unavailable", "That path is outside the workspace.", 400);
  if (typeof path !== "string" || path.includes("\0")) throw refused();
  let value = path.trim().replaceAll("\\", "/");
  if (value === WORKSPACE || value.startsWith(`${WORKSPACE}/`))
    value = value.slice(WORKSPACE.length);
  else if (value.startsWith("/")) throw refused();
  const segments: string[] = [];
  for (const segment of value.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) throw refused();
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  const relative = segments.join("/");
  return { absolute: relative ? `${WORKSPACE}/${relative}` : WORKSPACE, relative };
}

function clip(text: string, limit: number) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  // The start says what ran and the end how it finished; the middle goes.
  return `${text.slice(0, half)}\n… (${text.length - limit} characters left out) …\n${text.slice(-half)}`;
}

/** Run a shell command in the workspace (the `runCommand` tool). */
export async function runCommand(
  userId: string,
  command: string,
): Promise<{ exitCode: number | null; output: string }> {
  if (!command.trim()) throw new OneError("invalid_request", "There is no command to run.");
  return withSandbox(userId, async (sandbox) => {
    const result = await sandbox.run(command, { cwd: WORKSPACE, timeoutMs: COMMAND_TIMEOUT_MS });
    const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
    const entry: OneCommand = {
      at: new Date().toISOString(),
      command: clip(command, HISTORY_OUTPUT_LIMIT),
      exitCode: result.exitCode,
      output: clip(output, HISTORY_OUTPUT_LIMIT),
    };
    const { commands } = await readState(userId);
    await writeState(userId, { commands: [...commands, entry].slice(-HISTORY_LENGTH) });
    return { exitCode: result.exitCode, output: clip(output, OUTPUT_LIMIT) };
  });
}

function toFile(entry: SandboxEntry): OneFile | null {
  if (entry.path !== WORKSPACE && !entry.path.startsWith(`${WORKSPACE}/`)) return null;
  const path = entry.path.slice(WORKSPACE.length + 1);
  if (!path) return null;
  return { path, name: path.slice(path.lastIndexOf("/") + 1), type: entry.type, size: entry.size };
}

/** Files and directories under a workspace directory (the `listFiles` tool, the file panel). */
export async function listFiles(userId: string, path = ""): Promise<OneFile[]> {
  const { absolute } = workspacePath(path);
  return withSandbox(userId, async (sandbox) => {
    if (!(await sandbox.exists(absolute))) {
      throw new OneError("file_unavailable", "That directory does not exist.");
    }
    const entries = await sandbox.list(absolute, { depth: LIST_DEPTH });
    return entries
      .map(toFile)
      .filter((file): file is OneFile => file !== null)
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, LIST_LIMIT);
  });
}

export async function workspaceFileExists(userId: string, path: string): Promise<boolean> {
  const { absolute, relative } = workspacePath(path);
  if (!relative) return true;
  return withSandbox(userId, (sandbox) => sandbox.exists(absolute));
}

/** A workspace file's bytes (the download route). */
export async function readWorkspaceBytes(
  userId: string,
  path: string,
  limit = DOWNLOAD_LIMIT,
): Promise<{ path: string; data: Uint8Array }> {
  const { absolute, relative } = workspacePath(path);
  if (!relative) throw new OneError("file_unavailable", "That path is a directory.", 400);
  return withSandbox(userId, async (sandbox) => {
    if (!(await sandbox.exists(absolute))) {
      throw new OneError("file_unavailable", "That file does not exist.");
    }
    // Reading a directory fails in the provider; to the caller it is the same answer.
    const data = await sandbox.readFile(absolute).catch(() => null);
    if (!data) throw new OneError("file_unavailable", "That file cannot be read.");
    if (data.byteLength > limit) {
      throw new OneError("file_unavailable", "That file is too large to open here.", 413);
    }
    return { path: relative, data };
  });
}

/** A workspace file as text (the file panel, the `readFile` tool). */
export async function readWorkspaceFile(
  userId: string,
  path: string,
): Promise<{ path: string; content: string }> {
  const file = await readWorkspaceBytes(userId, path, TEXT_FILE_LIMIT);
  return { path: file.path, content: new TextDecoder().decode(file.data) };
}

/** Create or replace a text file in the workspace (the `writeFile` tool). */
export async function writeWorkspaceFile(
  userId: string,
  path: string,
  content: string,
): Promise<{ path: string; bytes: number }> {
  const { absolute, relative } = workspacePath(path);
  if (!relative) throw new OneError("file_unavailable", "That path is a directory.", 400);
  const bytes = new TextEncoder().encode(content).byteLength;
  if (bytes > WRITE_LIMIT) {
    throw new OneError("invalid_request", "That is too much to write to one file at once.");
  }
  return withSandbox(userId, async (sandbox) => {
    await sandbox.writeFile(absolute, content);
    return { path: relative, bytes };
  });
}

function view(userId: string, state: ComputerState): OneComputer {
  // "running" in the row is only true while someone holds the sandbox open: this process,
  // or another one that charged it recently. Otherwise the provider has paused it by now.
  const heldElsewhere =
    state.status === "running" &&
    state.billedAt !== null &&
    Date.now() - new Date(state.billedAt).getTime() < E2B_TIMEOUT_MS;
  const status =
    state.status === "off" || !sandboxProvider()
      ? "off"
      : live.has(userId) || heldElsewhere
        ? "running"
        : "paused";
  return { status, commands: state.commands };
}

/** The computer as the UI shows it, without starting it. */
export async function computerView(userId: string): Promise<OneComputer> {
  return view(userId, await readState(userId));
}

/**
 * The computer and, with `files`, its workspace. Listing files resumes a paused sandbox
 * (and so needs usage left); an account that never used the computer has none to start.
 */
export async function getComputer(
  userId: string,
  options: { files?: boolean } = {},
): Promise<{ computer: OneComputer; files?: OneFile[] }> {
  const state = await readState(userId);
  if (!options.files) return { computer: view(userId, state) };
  const files = state.sandboxId && sandboxProvider() ? await listFiles(userId) : [];
  return { computer: await computerView(userId), files };
}

/** Pause the computer now; its files stay. */
export async function stopComputer(userId: string): Promise<OneComputer> {
  await serialized(userId, async () => {
    if (live.has(userId)) return pauseLive(userId);
    const state = await readState(userId);
    if (state.status !== "running" || !state.sandboxId) return;
    // Held by another process, or left behind by one that stopped.
    await billOrphan(userId, state);
    await writeState(userId, { status: "paused", billedAt: null });
    await sandboxProvider()?.pause(state.sandboxId);
  });
  return computerView(userId);
}

/** After background work nobody is about to use the computer again: pause it right away. */
export async function releaseComputer(userId: string) {
  if (!live.has(userId)) return;
  await serialized(userId, () => pauseLive(userId)).catch((error) =>
    oneLogger().error("[one] pause computer", error),
  );
}

/** Remove the account's sandbox and its files (account deletion). */
export async function killComputer(userId: string) {
  await serialized(userId, async () => {
    const entry = live.get(userId);
    if (entry) {
      clearTimeout(entry.idleTimer);
      live.delete(userId);
      await recordComputerTime(userId, Date.now() - entry.billedAt);
    }
    // Read without creating the row: the account may never have used One.
    const [row] = await db
      .select({ computer: oneAgents.computer })
      .from(oneAgents)
      .where(eq(oneAgents.userId, userId))
      .limit(1);
    const state = stateOf(row?.computer);
    if (!state.sandboxId) return;
    await sandboxProvider()?.kill(state.sandboxId);
    await writeState(userId, { sandboxId: null, status: "off", billedAt: null });
  });
}
