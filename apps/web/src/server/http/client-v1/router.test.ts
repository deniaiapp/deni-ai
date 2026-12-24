import { beforeEach, describe, expect, it, vi } from "vitest";

const getRequestSession = vi.hoisted(() => vi.fn());
const checkRateLimit = vi.hoisted(() => vi.fn(async () => ({ allowed: true as const })));
const callerApi = vi.hoisted(() => ({
  chat: {
    getChatPage: vi.fn(),
    getChatStatus: vi.fn(),
    deleteChat: vi.fn(),
    updateChat: vi.fn(),
    setChatModel: vi.fn(),
    deleteAllChats: vi.fn(),
    getChatTranscript: vi.fn(),
    saveComparisonSession: vi.fn(),
    saveComparison: vi.fn(),
    deleteComparison: vi.fn(),
  },
  projects: {
    get: vi.fn(),
    update: vi.fn(),
    share: vi.fn(),
    unshare: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  },
  memory: { get: vi.fn(), addItem: vi.fn() },
  preferences: { get: vi.fn(), setPreferredModel: vi.fn() },
}));
const handleRunApi = vi.hoisted(() => vi.fn(async () => Response.json({ ok: true })));

vi.mock("@/server/http/run/router", () => ({ handleRunApi }));
vi.mock("@/lib/memory", () => ({ MEMORY_ITEM_LIMIT: 100 }));
vi.mock("@/lib/request-session.server", () => ({ getRequestSession }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit }));
vi.mock("@/server/api/root", () => ({ appRouter: { createCaller: () => callerApi } }));
vi.mock("@/db/drizzle", () => ({ db: {} }));
vi.mock("@/lib/plan-currency", () => ({ requestCountry: () => undefined }));
vi.mock("@/env", () => ({
  env: {
    NEXT_PUBLIC_BETTER_AUTH_URL: "http://localhost:3000",
    DESKTOP_MIN_CLIENT_VERSION: "1.0.0",
  },
}));

const { handleClientApi, isClientUpdateRequired, isNativeRunPath, matchClientRoute } =
  await import("./router");

const oauthSession = {
  credential: "oauth",
  session: { userId: "user_1" },
  user: { id: "user_1", isAnonymous: false },
};

function call(path: string, init: RequestInit = {}) {
  return handleClientApi(new Request(`http://localhost:3000/api/client/v1/${path}`, init), path);
}

beforeEach(() => {
  vi.clearAllMocks();
  getRequestSession.mockResolvedValue(oauthSession);
});

describe("matchClientRoute", () => {
  it("matches fixed and :id segments", () => {
    expect(matchClientRoute(["chats", "abc", "status"])?.params).toEqual(["abc"]);
    expect(matchClientRoute(["chats"])?.handlers.POST).toBeTypeOf("function");
    expect(matchClientRoute(["chats", "abc", "unknown"])).toBeNull();
  });
});

describe("handleClientApi", () => {
  it("answers 401 without a usable credential", async () => {
    getRequestSession.mockResolvedValue(null);
    const response = await call("chats/abc");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "unauthorized" });
    expect(getRequestSession).toHaveBeenCalledWith(expect.any(Request), { bearerScope: "chat" });
  });

  it("refuses guests", async () => {
    getRequestSession.mockResolvedValue({ ...oauthSession, user: { isAnonymous: true } });
    expect((await call("chats/abc")).status).toBe(403);
  });

  it("answers 404 for unknown endpoints and 405 for wrong methods", async () => {
    expect((await call("nope")).status).toBe(404);
    const response = await call("bootstrap", { method: "DELETE" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(getRequestSession).not.toHaveBeenCalled();
  });

  it("maps a missing chat to 404 not_found", async () => {
    callerApi.chat.getChatPage.mockResolvedValue(null);
    const response = await call("chats/abc");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "not_found",
      code: "not_found",
      message: "Chat not found",
    });
  });

  it("reports generation status", async () => {
    callerApi.chat.getChatStatus.mockResolvedValue({
      activeGenerationId: "gen_1",
      updated_at: new Date("2026-11-12T00:00:00Z"),
    });
    const response = await call("chats/abc/status");
    expect(await response.json()).toEqual({
      generating: true,
      updatedAt: "2026-11-12T00:00:00.000Z",
    });
  });

  it("validates JSON bodies", async () => {
    const wrongType = await call("chats/abc", { method: "PATCH", body: "{}" });
    expect(wrongType.status).toBe(415);
    const empty = await call("chats/abc", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(empty.status).toBe(400);
    expect(callerApi.chat.updateChat).not.toHaveBeenCalled();
  });

  it("updates fields and the chat model separately", async () => {
    callerApi.chat.getChatPage.mockResolvedValue({
      id: "abc",
      title: "Renamed",
      projectId: null,
      projectName: null,
      model: "claude-haiku-5.5",
      messages: [],
      oldestIndex: 0,
      hasMore: false,
    });
    const response = await call("chats/abc", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Renamed", model: "claude-haiku-5.5" }),
    });
    expect(response.status).toBe(200);
    expect(callerApi.chat.updateChat).toHaveBeenCalledWith({ id: "abc", title: "Renamed" });
    expect(callerApi.chat.setChatModel).toHaveBeenCalledWith({
      id: "abc",
      model: "claude-haiku-5.5",
    });
  });

  it("reports a tRPC input error by its first zod issue", async () => {
    const { TRPCError } = await import("@trpc/server");
    callerApi.preferences.setPreferredModel.mockRejectedValue(
      new TRPCError({
        code: "BAD_REQUEST",
        message: '[{"message":"Unknown model"}]',
        cause: Object.assign(new Error("zod"), { issues: [{ message: "Unknown model" }] }),
      }),
    );
    const response = await call("preferences/model", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "nope" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "invalid_request",
      message: "Unknown model",
    });
  });

  it("deletes with 204", async () => {
    expect((await call("chats/abc", { method: "DELETE" })).status).toBe(204);
    expect(callerApi.chat.deleteChat).toHaveBeenCalledWith({ id: "abc" });
  });

  it("asks outdated desktop clients to update, except on bootstrap", async () => {
    const headers = { "x-deni-client": "desktop/0.9.0 (windows; x86_64)" };
    const response = await call("chats/abc/status", { headers });
    expect(response.status).toBe(426);
    expect(await response.json()).toMatchObject({ code: "client_update_required" });
  });

  it("checks cookie-authenticated mutations for a same-origin request", async () => {
    getRequestSession.mockResolvedValue({ ...oauthSession, credential: "cookie" });
    const response = await call("chats/abc", {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    });
    expect(response.status).toBe(403);
    expect(callerApi.chat.deleteChat).not.toHaveBeenCalled();
  });

  it("rate limits per user", async () => {
    checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfter: 12 } as never);
    const response = await call("chats/abc/status");
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
  });

  it("returns 404 on malformed percent-encoded route segments", async () => {
    const response = await call("chats/%ZZ");
    expect(response.status).toBe(404);
    expect(callerApi.chat.getChatPage).not.toHaveBeenCalled();
  });
});

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

const project = {
  id: "p1",
  userId: "user_1",
  name: "Launch",
  description: null,
  instructions: "Be brief",
  color: "amber",
  defaultModel: null,
  organizationId: null,
  organizationName: null,
  canManage: true,
  canShare: true,
  archivedAt: null,
  createdAt: new Date("2026-11-01T00:00:00Z"),
  updatedAt: new Date("2026-11-12T00:00:00Z"),
};

describe("projects", () => {
  beforeEach(() => {
    callerApi.projects.get.mockResolvedValue({ project });
  });

  it("keeps the fields a partial update leaves out", async () => {
    const response = await call("projects/p1", json("PATCH", { name: "Renamed" }));
    expect(response.status).toBe(200);
    expect(callerApi.projects.update).toHaveBeenCalledWith({
      id: "p1",
      name: "Renamed",
      description: null,
      instructions: "Be brief",
      color: "amber",
      defaultModel: null,
    });
    expect(callerApi.projects.unshare).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body).toMatchObject({
      id: "p1",
      archivedAt: null,
      updatedAt: "2026-11-12T00:00:00.000Z",
    });
    // The owner's account id is not part of the contract.
    expect(body).not.toHaveProperty("userId");
  });

  it("archives and stops sharing without rewriting the fields", async () => {
    await call("projects/p1", json("PATCH", { archived: true, organizationId: null }));
    expect(callerApi.projects.update).not.toHaveBeenCalled();
    expect(callerApi.projects.archive).toHaveBeenCalledWith({ id: "p1" });
    expect(callerApi.projects.unshare).toHaveBeenCalledWith({ id: "p1" });
  });

  it("answers 404 for a project the account cannot open", async () => {
    callerApi.projects.get.mockResolvedValue(null);
    expect((await call("projects/p1")).status).toBe(404);
  });
});

describe("memory", () => {
  it("answers with the whole state after adding an item", async () => {
    callerApi.memory.get.mockResolvedValue({
      profile: {
        userId: "user_1",
        instructions: "",
        tone: "balanced",
        friendliness: "friendly",
        warmth: "warm",
        emojiStyle: "light",
        autoMemory: true,
      },
      items: [{ id: "m1", userId: "user_1", content: "Likes tea", source: "manual" }],
    });
    const response = await call("memory/items", json("POST", { content: " Likes tea " }));
    expect(callerApi.memory.addItem).toHaveBeenCalledWith({ content: "Likes tea" });
    expect(await response.json()).toEqual({
      profile: {
        instructions: "",
        tone: "balanced",
        friendliness: "friendly",
        warmth: "warm",
        emojiStyle: "light",
        autoMemory: true,
      },
      items: [{ id: "m1", content: "Likes tea", source: "manual" }],
      itemLimit: 100,
    });
  });
});

describe("comparisons", () => {
  it("creates with 201 and replaces with 200", async () => {
    callerApi.chat.saveComparisonSession.mockResolvedValue("c1");
    const messages = [
      { id: "1", role: "user", parts: [] },
      { id: "2", role: "assistant", parts: [] },
    ];
    const body = {
      leftModel: "a",
      rightModel: "b",
      leftSettings: {},
      rightSettings: { webSearch: true },
      leftMessages: messages,
      rightMessages: messages,
    };
    expect((await call("comparisons", json("POST", body))).status).toBe(201);
    const replaced = await call("comparisons/c1", json("PUT", body));
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toEqual({ id: "c1" });
    expect(callerApi.chat.saveComparisonSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "c1",
        rightSettings: expect.objectContaining({ webSearch: true }),
      }),
    );
  });

  it("routes continue apart from comparison ids", async () => {
    callerApi.chat.saveComparison.mockResolvedValue("chat1");
    const messages = [{ id: "1" }, { id: "2" }];
    const response = await call("comparisons/continue", json("POST", { messages }));
    expect(response.status).toBe(201);
    expect(callerApi.chat.saveComparison).toHaveBeenCalledWith({ messages });
  });
});

describe("Run", () => {
  it("passes the authenticated user on, multipart uploads included", async () => {
    const form = new FormData();
    form.set("file", new File(["x"], "a.txt"));
    const response = await call("run/attachments", { method: "POST", body: form });
    expect(response.status).toBe(200);
    expect(handleRunApi).toHaveBeenCalledWith(expect.any(Request), "attachments", {
      userId: "user_1",
    });
  });

  it("keeps connected apps and the Discord link out of reach", async () => {
    expect(isNativeRunPath(["run", "threads", "t1"])).toBe(true);
    for (const path of ["run/mcp", "run/discord", "run", "run/mcp/oauth/callback"]) {
      expect((await call(path)).status).toBe(404);
    }
    expect(handleRunApi).not.toHaveBeenCalled();
  });

  it("needs a credential like every other endpoint", async () => {
    getRequestSession.mockResolvedValue(null);
    expect((await call("run/state")).status).toBe(401);
    expect(handleRunApi).not.toHaveBeenCalled();
  });

  it("checks cookie-authenticated mutations for a same-origin request", async () => {
    getRequestSession.mockResolvedValue({ ...oauthSession, credential: "cookie" });
    const response = await call("run/threads/t1", {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    });
    expect(response.status).toBe(403);
    expect(handleRunApi).not.toHaveBeenCalled();
  });
});

describe("isClientUpdateRequired", () => {
  it("compares the desktop version with the minimum", () => {
    expect(isClientUpdateRequired("desktop/0.9.0", "1.0.0")).toBe(true);
    expect(isClientUpdateRequired("desktop/1.0.0", "1.0.0")).toBe(false);
    expect(isClientUpdateRequired(null, "1.0.0")).toBe(false);
    expect(isClientUpdateRequired("desktop/0.1.0", null)).toBe(false);
  });
});
