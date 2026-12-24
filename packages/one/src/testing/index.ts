import { PGlite } from "@electric-sql/pglite";
import * as schema from "@deniai/db";
import { publicMigrationsFolder } from "@deniai/db/paths";
import { createUsageEngine } from "@deniai/billing/server";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import type { SandboxEntry, SandboxHandle, SandboxProvider } from "../computer";
import {
  configureOne,
  loadOneConfig,
  type OneConfig,
  type OneDatabase,
  type OneDeps,
} from "../runtime";
import { oneUsageBinding } from "../usage-binding";

/**
 * Test-only helpers (`@deniai/one/testing`): an isolated PostgreSQL/WASM database with the
 * real `public` migrations, a configured runtime on the real usage engine, a mock model and
 * a fake sandbox. Never import this from production code.
 */
export type OneTestDb = { pglite: PGlite; db: PgliteDatabase<typeof schema> };

export async function createOneTestDb(): Promise<OneTestDb> {
  const pglite = new PGlite();
  // Production databases run in UTC; `timestamp` columns compare in the session zone.
  await pglite.exec("SET TIME ZONE 'UTC'");
  const db = drizzle({ client: pglite, schema });
  await migrate(db, { migrationsFolder: publicMigrationsFolder });
  return { pglite, db };
}

/** Empty every table the tests write. Deleting the users takes the `one_*` rows along. */
export async function resetOneTables(pglite: PGlite) {
  await pglite.exec(
    `TRUNCATE product_usage, usage_quota, usage_reservation, billing, "user" CASCADE`,
  );
}

export async function seedTestUser(pglite: PGlite, id: string) {
  await pglite.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $1, $2, true)`,
    [id, `${id}@example.com`],
  );
}

/** A test configuration: a fixed key and no providers. */
export function testOneConfig(overrides: Partial<OneConfig> = {}): OneConfig {
  return {
    ...loadOneConfig({ ONE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") }),
    ...overrides,
  };
}

/**
 * Configure the runtime against a test database with the real usage engine. Without
 * `sandbox` the computer is off; without `languageModel` no model can be called.
 */
export function configureOneForTest(
  testDb: OneTestDb,
  overrides: Partial<Omit<OneDeps, "db" | "config">> & { config?: Partial<OneConfig> } = {},
) {
  const engine = createUsageEngine({ db: testDb.db });
  const deps: OneDeps = {
    db: testDb.db as unknown as OneDatabase,
    usage: overrides.usage ?? oneUsageBinding(engine),
    config: testOneConfig(overrides.config),
    logger: overrides.logger ?? {
      error: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    },
    languageModel: overrides.languageModel,
    sandbox: overrides.sandbox ?? null,
  };
  configureOne(deps);
  return { deps, engine };
}

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type StreamPart =
  Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer T>
    ? T
    : never;

const USAGE = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};

/** One answer of the mock model: text, or a tool call. */
export type MockStep = string | { tool: string; input: unknown };

/**
 * A language model that answers its calls with `steps` in order (the last one repeats),
 * each reporting 100 input and 20 output tokens. `onCall` runs before each answer.
 */
export function mockModel(
  steps: MockStep | MockStep[],
  options: { onCall?: (call: number) => Promise<void> | void } = {},
) {
  const list = Array.isArray(steps) ? steps : [steps];
  let calls = 0;
  const next = async () => {
    const call = calls++;
    await options.onCall?.(call);
    return { step: list[Math.min(call, list.length - 1)], call };
  };
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const { step, call } = await next();
      const content: GenerateResult["content"] =
        typeof step === "string"
          ? [{ type: "text", text: step }]
          : [
              {
                type: "tool-call",
                toolCallId: `call_${call}`,
                toolName: step.tool,
                input: JSON.stringify(step.input),
              },
            ];
      return {
        content,
        finishReason:
          typeof step === "string"
            ? { unified: "stop", raw: "stop" }
            : { unified: "tool-calls", raw: "tool_use" },
        usage: USAGE,
        warnings: [],
      };
    },
    doStream: async () => {
      const { step, call } = await next();
      const body: StreamPart[] =
        typeof step === "string"
          ? [
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: step },
              { type: "text-end", id: "t1" },
            ]
          : [
              {
                type: "tool-call",
                toolCallId: `call_${call}`,
                toolName: step.tool,
                input: JSON.stringify(step.input),
              },
            ];
      return {
        stream: convertArrayToReadableStream<StreamPart>([
          { type: "stream-start", warnings: [] },
          ...body,
          {
            type: "finish",
            finishReason:
              typeof step === "string"
                ? { unified: "stop", raw: "stop" }
                : { unified: "tool-calls", raw: "tool_use" },
            usage: USAGE,
          },
        ]),
      };
    },
  });
}

/** A model that answers every call with `text`. */
export function mockTextModel(text: string, options?: Parameters<typeof mockModel>[1]) {
  return mockModel(text, options);
}

/** What a fake sandbox did, for assertions. */
export type FakeSandboxLog = {
  created: number;
  connected: number;
  paused: number;
  killed: number;
  commands: string[];
};

/**
 * An in-memory {@link SandboxProvider}: files are a map, every command prints its own text
 * and exits 0. `files` and `log` are shared by every sandbox it creates.
 */
export function fakeSandbox(): {
  provider: SandboxProvider;
  files: Map<string, string>;
  log: FakeSandboxLog;
} {
  const files = new Map<string, string>();
  const log: FakeSandboxLog = { created: 0, connected: 0, paused: 0, killed: 0, commands: [] };
  const handle = (id: string): SandboxHandle => ({
    id,
    run: async (command) => {
      log.commands.push(command);
      return { exitCode: 0, stdout: `ran: ${command}`, stderr: "" };
    },
    list: async (path) =>
      [...files.keys()]
        .filter((file) => file.startsWith(`${path}/`))
        .map((file): SandboxEntry => ({ path: file, type: "file", size: files.get(file)!.length })),
    exists: async (path) =>
      path === "/workspace" ||
      files.has(path) ||
      [...files.keys()].some((f) => f.startsWith(`${path}/`)),
    readFile: async (path) => {
      const content = files.get(path);
      if (content === undefined) throw new Error("not a file");
      return new TextEncoder().encode(content);
    },
    writeFile: async (path, data) => {
      files.set(path, data);
    },
    makeDir: async () => undefined,
  });
  let next = 0;
  return {
    files,
    log,
    provider: {
      create: async () => {
        log.created++;
        return handle(`sandbox_${++next}`);
      },
      connect: async (id) => {
        log.connected++;
        return handle(id);
      },
      pause: async () => {
        log.paused++;
      },
      kill: async () => {
        log.killed++;
        files.clear();
      },
    },
  };
}
