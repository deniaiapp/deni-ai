import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, expect, test, vi } from "vitest";
import { apiKey, deviceAuthCode } from "@/db/schema";

type Row = Record<string, unknown>;
type Query = Promise<unknown[]> & {
  where: () => Query;
  limit: () => Query;
  orderBy: () => Query;
  for: () => Query;
};

const state = vi.hoisted(() => ({
  code: {} as Row,
  keys: [] as Row[],
  deleted: [] as unknown[],
  codes: [] as Row[],
}));

vi.mock("@/env", () => ({ env: { NEXT_PUBLIC_BETTER_AUTH_URL: "http://localhost:3000" } }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/client-ip", () => ({ resolveClientIp: () => "127.0.0.1" }));
vi.mock("@/lib/crypto", () => ({
  encryptToB64: async (value: string) => `enc:${value}`,
  decryptFromB64: async (value: string) => value.replace(/^enc:/, ""),
}));
vi.mock("@deniai/auth/api-key", () => ({
  generateApiKey: () => "deni_rawkey",
  hashApiKey: async (raw: string) => `hash:${raw}`,
  getKeyPrefix: (raw: string) => raw.slice(0, 5),
}));

vi.mock("@/lib/api-key-quota", async () => {
  const { db } = await import("@/db/drizzle");
  return {
    MAX_API_KEYS: 5,
    MAX_DEVICE_KEYS: 3,
    withApiKeyLock: (_database: unknown, _userId: string, run: (tx: unknown) => unknown) => run(db),
  };
});

vi.mock("@/db/drizzle", () => {
  function rowsFor(table: unknown) {
    return table === deviceAuthCode ? [state.code] : table === apiKey ? state.keys : [];
  }
  // A real promise with the query-builder methods attached, so awaiting any step yields the rows.
  const chain = (table: unknown) => {
    const query: Query = Object.assign(Promise.resolve(rowsFor(table)), {
      where: () => query,
      limit: () => query,
      orderBy: () => query,
      for: () => query,
    });
    return query;
  };
  return {
    db: {
      select: () => ({ from: (table: unknown) => chain(table) }),
      update: (table: unknown) => ({
        set: (values: Row) => ({
          where: () => {
            if (table === deviceAuthCode) Object.assign(state.code, values);
            return Promise.resolve();
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (values: Row) => {
          if (table === deviceAuthCode) state.codes.push(values);
          return {
            returning: async () => {
              if (table === apiKey) state.keys.push({ id: "key-1", ...values });
              return [{ id: "key-1" }];
            },
          };
        },
      }),
      delete: (table: unknown) => ({
        where: (condition: SQL) => {
          if (table === apiKey) {
            const { params } = new PgDialect().sqlToQuery(condition);
            state.deleted.push(...params);
            state.keys = state.keys.filter((key) => !params.includes(key.id));
          }
          return Object.assign(Promise.resolve(), { returning: async () => [] });
        },
      }),
      execute: async () => [],
      transaction: async (run: (tx: unknown) => unknown) => {
        const { db } = await import("@/db/drizzle");
        return run(db);
      },
    },
  };
});

const { POST } = await import("./route");

function poll(headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/device-auth", {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "poll", deviceCode: "a".repeat(64) }),
    }),
  );
}

beforeEach(() => {
  state.keys = [];
  state.deleted = [];
  state.codes = [];
  state.code = {
    id: "code-1",
    deviceCode: "a".repeat(64),
    userId: "user",
    approved: true,
    issuedApiKeyEnc: null,
    issuedApiKeyId: null,
    issuedAt: null,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  };
});

test("a lost response can be recovered once within the window", async () => {
  const first = await (await poll()).json();
  expect(first).toMatchObject({ approved: true, apiKey: "deni_rawkey", apiKeyId: "key-1" });
  expect(state.code.issuedApiKeyEnc).toBe("enc:deni_rawkey");

  const retry = await (await poll()).json();
  expect(retry).toMatchObject({ approved: true, apiKey: "deni_rawkey", apiKeyId: "key-1" });
  expect(state.code.issuedApiKeyEnc).toBeNull();

  const third = await (await poll()).json();
  expect(third).toEqual({ approved: true, apiKeyUnavailable: true });
});

test("the encrypted copy is wiped and not handed out after the window", async () => {
  await poll();
  state.code.issuedAt = new Date(Date.now() - 10 * 60_000);

  const late = await (await poll()).json();
  expect(late).toEqual({ approved: true, apiKeyUnavailable: true });
  expect(state.code.issuedApiKeyEnc).toBeNull();
});

test("a key the user already revoked is not handed out again", async () => {
  await poll();
  state.keys = [];

  const retry = await (await poll()).json();
  expect(retry).toEqual({ approved: true, apiKeyUnavailable: true });
  expect(state.code.issuedApiKeyEnc).toBeNull();
});

test("the key is a sign-in named after the app that polls", async () => {
  await poll({ "x-client": "flixa-cli" });
  expect(state.keys).toEqual([
    expect.objectContaining({ id: "key-1", kind: "device", name: "Flixa CLI" }),
  ]);
});

test("a code started before the client was stored falls back to the polling app", async () => {
  state.code.client = null;
  await poll({ "x-client": "flixa-zed" });
  expect(state.keys).toEqual([expect.objectContaining({ name: "Flixa for Zed" })]);
});

test("the key is named after the app that started the sign-in", async () => {
  state.code.client = "flixa-app";
  await poll({ "x-client": "flixa-cli" });
  expect(state.keys).toEqual([expect.objectContaining({ name: "Flixa App" })]);
});

test("starting a sign-in remembers the known app that asked", async () => {
  const initiate = (headers: Record<string, string>) =>
    POST(
      new Request("http://localhost/api/device-auth", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "initiate" }),
      }),
    );
  await initiate({ "x-client": "flixa-app" });
  await initiate({ "x-client": "something-else" });
  expect(state.codes.map((code) => code.client)).toEqual(["flixa-app", null]);
});

test("past the cap, the sign-in unused the longest makes room instead of an error", async () => {
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));
  state.keys = [
    { id: "recent", lastUsedAt: day(20), createdAt: day(1) },
    { id: "stale", lastUsedAt: day(3), createdAt: day(2) },
    { id: "unused", lastUsedAt: null, createdAt: day(10) },
  ];

  const body = await (await poll()).json();
  expect(body).toMatchObject({ approved: true, apiKey: "deni_rawkey" });
  expect(state.deleted).toContain("stale");
  expect(state.keys.map((key) => key.id)).toEqual(["recent", "unused", "key-1"]);
});
