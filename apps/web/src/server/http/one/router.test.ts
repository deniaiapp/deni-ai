import { beforeEach, expect, test, vi } from "vitest";

class FakeOneError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const mocks = vi.hoisted(() => ({
  session: { session: { userId: "user-1" }, user: { isAnonymous: false } } as unknown,
  configured: true,
  rateAllowed: true,
  rejected: null as Response | null,
  env: { ONE_ENABLED: true, NEXT_PUBLIC_BETTER_AUTH_URL: "https://app.example" },
  getState: vi.fn(async (userId: string) => ({ userId })),
  createSchedule: vi.fn(),
  finishSignIn: vi.fn(),
  handleChat: vi.fn(async () => new Response("stream")),
}));

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("@/i18n/locale", () => ({ getPreferredLocale: () => "ja" }));
vi.mock("@/env", () => ({ env: mocks.env }));
vi.mock("@/lib/mutation-request", () => ({ guardMutationRequest: () => mocks.rejected }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () =>
    mocks.rateAllowed ? { allowed: true } : { allowed: false, retryAfter: 30 },
}));
vi.mock("@/lib/one/runtime.server", () => ({
  ensureOneConfigured: () => (mocks.configured ? { ok: true } : { ok: false, message: "x" }),
}));
vi.mock("@deniai/one/state", () => ({ getState: mocks.getState }));
vi.mock("@deniai/one/schedules", () => ({ createSchedule: mocks.createSchedule }));
vi.mock("@deniai/one/connections", () => ({ finishSignIn: mocks.finishSignIn }));
vi.mock("@deniai/one/chat", () => ({ handleChat: mocks.handleChat }));
vi.mock("@deniai/one/errors", () => ({
  isOneError: (error: unknown) => error instanceof FakeOneError,
}));

const { handleOneApi } = await import("./router");

const signedIn = { session: { userId: "user-1" }, user: { isAnonymous: false } };

function call(method: string, path: string, body?: unknown) {
  return handleOneApi(
    new Request(`https://app.example/api/one/${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }),
    path.split("?")[0],
  );
}

beforeEach(() => {
  mocks.session = signedIn;
  mocks.configured = true;
  mocks.rateAllowed = true;
  mocks.rejected = null;
  mocks.env.ONE_ENABLED = true;
  vi.clearAllMocks();
});

test("the switch turns the whole API off", async () => {
  mocks.env.ONE_ENABLED = false;
  const response = await call("GET", "state");
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "one_disabled" });
  expect(mocks.getState).not.toHaveBeenCalled();
});

test("a signed-in account reads its own state", async () => {
  const response = await call("GET", "state");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ userId: "user-1" });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

test("signed-out requests and guests are refused", async () => {
  mocks.session = null;
  expect((await call("GET", "state")).status).toBe(401);

  mocks.session = { session: { userId: "guest" }, user: { isAnonymous: true } };
  const guest = await call("GET", "state");
  expect(guest.status).toBe(403);
  expect(await guest.json()).toEqual({ error: "guest_account" });
  expect(mocks.getState).not.toHaveBeenCalled();
});

test("unknown paths and methods are told apart", async () => {
  expect((await call("GET", "nothing/here")).status).toBe(404);
  const method = await call("DELETE", "state");
  expect(method.status).toBe(405);
  expect(await method.json()).toEqual({ error: "method_not_allowed" });
});

test("a mutation from another origin stops before the session is read", async () => {
  mocks.rejected = Response.json({ error: "forbidden" }, { status: 403 });
  const response = await call("POST", "schedules", { name: "Brief" });
  expect(response.status).toBe(403);
  expect(mocks.createSchedule).not.toHaveBeenCalled();
});

test("an unconfigured runtime answers 503", async () => {
  mocks.configured = false;
  const response = await call("GET", "state");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "one_unconfigured" });
});

test("a runtime error keeps its code, status and message", async () => {
  mocks.createSchedule.mockRejectedValueOnce(
    new FakeOneError("invalid_request", "That schedule is not valid.", 400),
  );
  const response = await call("POST", "schedules", { name: "Brief" });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: "invalid_request",
    message: "That schedule is not valid.",
  });

  mocks.getState.mockRejectedValueOnce(new Error("database password"));
  const hidden = await call("GET", "state");
  expect(hidden.status).toBe(500);
  expect(await hidden.json()).toEqual({ error: "internal_error" });
});

test("chat is rate-limited per account", async () => {
  mocks.rateAllowed = false;
  const limited = await call("POST", "chat", { messages: [] });
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("30");
  expect(mocks.handleChat).not.toHaveBeenCalled();

  mocks.rateAllowed = true;
  expect((await call("POST", "chat", { messages: [] })).status).toBe(200);
  expect(mocks.handleChat).toHaveBeenCalledWith(expect.any(Request), {
    userId: "user-1",
    locale: "ja",
  });
});

test("an app sign-in returns to the apps page with its result", async () => {
  mocks.finishSignIn.mockResolvedValueOnce({ id: "con_1" });
  const done = await call("GET", "connections/oauth/callback?state=s&code=c");
  expect(done.status).toBe(302);
  expect(done.headers.get("Location")).toBe("https://app.example/one/apps?connected=con_1");
  expect(mocks.finishSignIn).toHaveBeenCalledWith("user-1", { state: "s", code: "c" });

  const refused = await call("GET", "connections/oauth/callback?error=access_denied");
  const location = new URL(refused.headers.get("Location") ?? "");
  expect(location.pathname).toBe("/one/apps");
  expect(location.searchParams.get("error")).toBeTruthy();

  mocks.session = null;
  const signedOut = await call("GET", "connections/oauth/callback?state=s&code=c");
  expect(new URL(signedOut.headers.get("Location") ?? "").pathname).not.toBe("/one/apps");
});
