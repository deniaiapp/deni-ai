import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ database: {} as Record<string, unknown> }));
vi.mock("@/db/drizzle", () => ({
  db: new Proxy({}, { get: (_target, key) => state.database[key as string] }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({
        session: { userId: "current-user" },
        user: { isAnonymous: false },
      })),
    },
  },
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));

const { apiKeysRouter } = await import("@/server/api/routers/api-keys");
const { POST } = await import("@/server/http/device-auth/route");
const dialect = new PgDialect();
type Key = { id: string; userId: string; name: string; kind?: "manual" | "device" };
type Device = {
  id: string;
  deviceCode: string;
  userCode: string;
  userId: string;
  approved: boolean;
  expiresAt: Date;
  issuedApiKeyId: string | null;
  issuedApiKeyEnc: string | null;
};
let keys: Key[];
let devices: Device[];
let lockCount = 0;
let failDeviceUpdate: boolean;

function database() {
  let tail = Promise.resolve();
  const select = () => ({
    from: (table: Parameters<typeof getTableName>[0]) => ({
      where: (condition: SQL) => {
        const { params } = dialect.sqlToQuery(condition);
        const rows =
          getTableName(table) === "api_key"
            ? keys.filter(
                (key) =>
                  params.includes(key.userId) &&
                  (!params.includes("device") || key.kind === "device"),
              )
            : devices.filter((device) =>
                params.some((value) =>
                  [device.id, device.deviceCode, device.userCode].includes(String(value)),
                ),
              );
        return Object.assign(Promise.resolve(rows), {
          orderBy: async () => rows,
          limit: () =>
            Object.assign(Promise.resolve(rows.map((row) => ({ ...row }))), {
              for: async () => rows.map((row) => ({ ...row })),
            }),
        });
      },
    }),
  });
  return {
    select,
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      let release: (() => void) | undefined;
      let snapshot: { keys: Key[]; devices: Device[] } | undefined;
      const tx = {
        select,
        execute: async (statement: SQL) => {
          const { sql, params } = dialect.sqlToQuery(statement);
          if (sql.includes('FROM "user"') && sql.includes("FOR UPDATE")) {
            lockCount++;
            const previous = tail;
            tail = new Promise<void>((resolve) => {
              release = resolve;
            });
            await previous;
            snapshot = { keys: structuredClone(keys), devices: structuredClone(devices) };
            return [];
          }
          expect(snapshot, "key insertion must follow the account row lock").toBeDefined();
          expect(sql).toContain("INSERT INTO api_key");
          expect(sql).toContain("kind = 'manual'");
          if (keys.filter((key) => key.kind !== "device").length >= 5) return [];
          const key = {
            id: `key-${keys.length}`,
            userId: String(params[0]),
            name: String(params[1]),
          };
          keys.push(key);
          return [{ id: key.id }];
        },
        insert: () => ({
          values: (values: Omit<Key, "id">) => ({
            returning: async () => {
              expect(snapshot).toBeDefined();
              const key = { ...values, id: `key-${keys.length}` };
              keys.push(key);
              return [{ id: key.id }];
            },
          }),
        }),
        update: () => ({
          set: (values: Partial<Device>) => ({
            where: async (condition: SQL) => {
              if (failDeviceUpdate) throw new Error("Simulated device update failure");
              const { params } = dialect.sqlToQuery(condition);
              const row = devices.find((device) => params.includes(device.id));
              if (row) Object.assign(row, values);
            },
          }),
        }),
        delete: () => ({
          where: (condition: SQL) => ({
            returning: async () => {
              const { params } = dialect.sqlToQuery(condition);
              const found = keys.filter(
                (key) => params.includes(key.id) && params.includes(key.userId),
              );
              keys = keys.filter((key) => !found.includes(key));
              return found;
            },
          }),
        }),
      };
      try {
        return await run(tx);
      } catch (error) {
        if (snapshot) {
          keys = snapshot.keys;
          devices = snapshot.devices;
        }
        throw error;
      } finally {
        release?.();
      }
    },
  };
}

beforeEach(() => {
  keys = Array.from({ length: 4 }, (_, index) => ({
    id: `existing-${index}`,
    userId: "current-user",
    name: "Existing",
  }));
  devices = ["first", "second"].map((id) => ({
    id,
    deviceCode: (id === "first" ? "a" : "b").repeat(64),
    userCode: id === "first" ? "ABCD-EFGH" : "JKLM-NPQR",
    userId: "current-user",
    approved: true,
    expiresAt: new Date(Date.now() + 60_000),
    issuedApiKeyId: null,
    issuedApiKeyEnc: null,
  }));
  lockCount = 0;
  failDeviceUpdate = false;
  state.database = database();
});

function caller() {
  return apiKeysRouter.createCaller({
    db: state.database,
    session: { session: { userId: "current-user" }, user: { isAnonymous: false } },
  } as unknown as Parameters<typeof apiKeysRouter.createCaller>[0]);
}
function deviceRequest(action: string, fields: Record<string, string>) {
  if (fields.deviceCode)
    fields = { ...fields, deviceCode: (fields.deviceCode === "first" ? "a" : "b").repeat(64) };
  if (fields.userCode)
    fields = { ...fields, userCode: fields.userCode === "first" ? "ABCD-EFGH" : "JKLM-NPQR" };
  return POST(
    new Request("http://localhost/api/device-auth", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ action, ...fields }),
    }),
  );
}

test.each([null, "http://sibling.localhost:3000", "https://attacker.example"])(
  "device approval rejects untrusted origin %s without modifying keys",
  async (origin) => {
    const response = await POST(
      new Request("http://localhost/api/device-auth", {
        method: "POST",
        headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
        body: JSON.stringify({ action: "approve", userCode: "first" }),
      }),
    );
    expect(response.status).toBe(403);
    expect(lockCount).toBe(0);
    expect(devices[0].approved).toBe(true);
  },
);

test("device approval rejects simple-request media types", async () => {
  const response = await POST(
    new Request("http://localhost/api/device-auth", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "text/plain" },
      body: JSON.stringify({ action: "approve", userCode: "first" }),
    }),
  );
  expect(response.status).toBe(415);
  expect(lockCount).toBe(0);
});

test("concurrent tRPC creates stop at five and all acquire the account lock", async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => caller().create({ name: "Concurrent" })),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(keys).toHaveLength(5);
  expect(lockCount).toBe(8);
});

test("device sign-ins take the account lock but no slot of the manual quota", async () => {
  const results = await Promise.all([
    caller().create({ name: "Concurrent" }),
    deviceRequest("poll", { deviceCode: "first" }),
    deviceRequest("poll", { deviceCode: "second" }),
  ]);
  expect(lockCount).toBe(3);
  for (const result of results) {
    if (result instanceof Response) expect((await result.json()).apiKey).toBeTruthy();
  }
  // The fifth manual key and both sign-ins exist; a sixth manual key is still refused.
  expect(keys.filter((key) => key.kind !== "device")).toHaveLength(5);
  expect(keys.filter((key) => key.kind === "device")).toHaveLength(2);
  await expect(caller().create({ name: "Sixth" })).rejects.toThrow("Maximum of 5 API keys");
});

test("an app can sign in while the manual quota is full", async () => {
  keys.push({ id: "fifth", userId: "current-user", name: "Existing" });
  devices[0].approved = false;

  const approval = await deviceRequest("approve", { userCode: "first" });
  expect(approval.status).toBe(200);
  expect(devices[0].approved).toBe(true);
  // Approving issues nothing and revokes nothing, so it needs no account lock.
  expect(lockCount).toBe(0);
  expect(keys).toHaveLength(5);

  const body = await (await deviceRequest("poll", { deviceCode: "first" })).json();
  expect(body.apiKey).toBeTruthy();
  expect(keys).toHaveLength(6);
  expect(keys.at(-1)).toMatchObject({ kind: "device", name: "Flixa" });
});

test("repeated polling issues one key and redelivers it at most once", async () => {
  const responses = await Promise.all([
    deviceRequest("poll", { deviceCode: "first" }),
    deviceRequest("poll", { deviceCode: "first" }),
  ]);
  const bodies = await Promise.all(responses.map((response) => response.json()));
  // The second poll is the recovery path for a lost response: same key, no second key.
  expect(bodies.filter((body) => body.apiKey)).toHaveLength(2);
  expect(new Set(bodies.map((body) => body.apiKey)).size).toBe(1);
  expect(keys).toHaveLength(5);

  const third = await (await deviceRequest("poll", { deviceCode: "first" })).json();
  expect(third.apiKey).toBeUndefined();
  expect(third.apiKeyUnavailable).toBe(true);
  expect(keys).toHaveLength(5);
});

test("a failed device update rolls back the inserted key", async () => {
  failDeviceUpdate = true;
  await expect(deviceRequest("poll", { deviceCode: "first" })).rejects.toThrow("Simulated");
  expect(keys).toHaveLength(4);
  expect(devices[0].issuedApiKeyId).toBeNull();
});

test("a failed approval leaves the code unapproved and the keys alone", async () => {
  keys.push({ id: "fifth", userId: "current-user", name: "Existing" });
  devices[0].approved = false;
  failDeviceUpdate = true;
  await expect(deviceRequest("approve", { userCode: "first" })).rejects.toThrow("Simulated");
  expect(keys).toHaveLength(5);
  expect(devices[0].approved).toBe(false);
});
