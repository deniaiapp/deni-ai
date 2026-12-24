import type { OneErrorCode } from "@deniai/one/contract";
import { env } from "@/env";
import { getPreferredLocale } from "@/i18n/locale";
import { auth } from "@/lib/auth";
import { guardMutationRequest } from "@/lib/mutation-request";
import { ensureOneConfigured } from "@/lib/one/runtime.server";
import { checkRateLimit } from "@/lib/rate-limit";
import { signInPath } from "@/lib/sign-in-redirect";

/**
 * Deni One's API: `/api/one/<resource>/...`, dispatched here from the catch-all route
 * (`src/routes/api/one/$.ts`). The table of routes and shapes is the header of
 * `@deniai/one/contract`. Every handler runs for a signed-in, non-guest user against the
 * configured `@deniai/one` runtime; its modules are imported per endpoint so a request
 * loads only what it uses. Errors are `{ error: OneErrorCode, message? }`.
 */

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Context = { request: Request; url: URL; userId: string; locale: "en" | "ja"; origin: string };
type Handler = (context: Context, params: string[]) => Promise<Response>;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status: number, error: OneErrorCode, message?: string) {
  return json(message ? { error, message } : { error }, status);
}

async function body<T extends Record<string, unknown>>(request: Request): Promise<Partial<T>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Partial<T>) : {};
  } catch {
    return {};
  }
}

/** Per-user fixed-window limit; a Response when exceeded. */
async function limit(userId: string, name: string, maxPerMinute: number) {
  const result = await checkRateLimit({
    key: `one:${name}:${userId}`,
    windowMs: 60_000,
    maxRequests: maxPerMinute,
  });
  if (result.allowed) return null;
  return Response.json(
    { error: "rate_limited" satisfies OneErrorCode },
    { status: 429, headers: { "Retry-After": String(result.retryAfter) } },
  );
}

/** `Content-Disposition` for a download whose name may hold non-ASCII characters. */
function attachment(path: string) {
  const name = path.split("/").at(-1) || "file";
  const ascii = name.replace(/[^A-Za-z0-9._-]+/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const handlers: Record<string, Partial<Record<Method, Handler>>> = {
  state: {
    GET: async ({ userId }) => {
      const { getState } = await import("@deniai/one/state");
      return json(await getState(userId));
    },
    PATCH: async ({ request, userId }) => {
      const input = await body<{ timezone: string; mode: string; instructions: string }>(request);
      const { updateSettings } = await import("@deniai/one/state");
      return json(
        await updateSettings(userId, {
          ...(typeof input.timezone === "string" ? { timezone: input.timezone } : {}),
          ...(typeof input.mode === "string" ? { mode: input.mode } : {}),
          ...(typeof input.instructions === "string" ? { instructions: input.instructions } : {}),
        }),
      );
    },
  },

  conversation: {
    GET: async ({ userId }) => {
      const { listMessages } = await import("@deniai/one/conversation");
      return json({ messages: await listMessages(userId) });
    },
  },

  "conversation/read": {
    POST: async ({ userId }) => {
      const { markRead } = await import("@deniai/one/conversation");
      await markRead(userId);
      return json({ ok: true });
    },
  },

  "conversation/reset": {
    POST: async ({ request, userId }) => {
      const limited = await limit(userId, "reset", 20);
      if (limited) return limited;
      const input = await body<{ clear: boolean }>(request);
      const { resetConversation } = await import("@deniai/one/conversation");
      return json({ messages: await resetConversation(userId, { clear: input.clear === true }) });
    },
  },

  chat: {
    POST: async ({ request, userId, locale }) => {
      const limited = await limit(userId, "chat", 40);
      if (limited) return limited;
      const { handleChat } = await import("@deniai/one/chat");
      return handleChat(request, { userId, locale });
    },
  },

  memories: {
    DELETE: async ({ request, userId }) => {
      const input = await body<{ ids: unknown }>(request);
      const ids = Array.isArray(input.ids)
        ? input.ids.filter((id): id is string => typeof id === "string").slice(0, 200)
        : [];
      const { forgetMemories } = await import("@deniai/one/memories");
      return json({ memories: await forgetMemories(userId, ids) });
    },
  },

  schedules: {
    POST: async ({ request, userId, locale }) => {
      const limited = await limit(userId, "schedules", 30);
      if (limited) return limited;
      const { createSchedule } = await import("@deniai/one/schedules");
      const schedule = await createSchedule(userId, (await body(request)) as never, locale);
      return json({ schedule }, 201);
    },
  },

  "schedules/:id": {
    PATCH: async ({ request, userId, locale }, [id]) => {
      const { updateSchedule } = await import("@deniai/one/schedules");
      const schedule = await updateSchedule(userId, id!, (await body(request)) as never, locale);
      return json({ schedule });
    },
    DELETE: async ({ userId }, [id]) => {
      const { deleteSchedule } = await import("@deniai/one/schedules");
      await deleteSchedule(userId, id!);
      return json({ ok: true });
    },
  },

  "schedules/:id/run": {
    POST: async ({ userId }, [id]) => {
      const limited = await limit(userId, "schedule-run", 10);
      if (limited) return limited;
      const { runScheduleNow } = await import("@deniai/one/schedules");
      return json({ task: await runScheduleNow(userId, id!) }, 202);
    },
  },

  tasks: {
    GET: async ({ userId }) => {
      const { listTasks } = await import("@deniai/one/tasks");
      return json({ tasks: await listTasks(userId) });
    },
  },

  "tasks/:id/cancel": {
    POST: async ({ userId }, [id]) => {
      const { cancelTask } = await import("@deniai/one/tasks");
      return json({ task: await cancelTask(userId, id!) });
    },
  },

  connections: {
    GET: async ({ userId }) => {
      const { connectionCatalog, listConnections } = await import("@deniai/one/connections");
      return json({ connections: await listConnections(userId), catalog: connectionCatalog() });
    },
    POST: async ({ request, userId, origin }) => {
      const limited = await limit(userId, "connect", 20);
      if (limited) return limited;
      const { addConnection } = await import("@deniai/one/connections");
      return json(await addConnection(userId, (await body(request)) as never, origin), 201);
    },
  },

  "connections/:id": {
    PATCH: async ({ request, userId }, [id]) => {
      const input = await body<{ enabled: boolean; alwaysAllow: Record<string, boolean> }>(request);
      const { updateConnection } = await import("@deniai/one/connections");
      const alwaysAllow =
        input.alwaysAllow && typeof input.alwaysAllow === "object"
          ? Object.fromEntries(
              Object.entries(input.alwaysAllow).filter(([, value]) => typeof value === "boolean"),
            )
          : undefined;
      return json({
        connection: await updateConnection(userId, id!, {
          ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
          ...(alwaysAllow ? { alwaysAllow } : {}),
        }),
      });
    },
    DELETE: async ({ userId }, [id]) => {
      const { removeConnection } = await import("@deniai/one/connections");
      await removeConnection(userId, id!);
      return json({ ok: true });
    },
  },

  "connections/:id/sign-in": {
    POST: async ({ userId, origin }, [id]) => {
      const limited = await limit(userId, "connect", 20);
      if (limited) return limited;
      const { startSignIn } = await import("@deniai/one/connections");
      return json(await startSignIn(userId, id!, origin));
    },
  },

  "connections/:id/tools": {
    GET: async ({ userId }, [id]) => {
      const { listConnectionTools } = await import("@deniai/one/connections");
      return json({ tools: await listConnectionTools(userId, id!) });
    },
  },

  computer: {
    GET: async ({ url, userId }) => {
      const limited = await limit(userId, "computer", 120);
      if (limited) return limited;
      const { getComputer } = await import("@deniai/one/computer");
      return json(await getComputer(userId, { files: url.searchParams.get("files") === "1" }));
    },
    POST: async ({ request, userId }) => {
      const input = await body<{ action: string }>(request);
      if (input.action !== "stop") return fail(400, "invalid_request");
      const { stopComputer } = await import("@deniai/one/computer");
      return json({ computer: await stopComputer(userId) });
    },
  },

  "computer/file": {
    GET: async ({ url, userId }) => {
      const path = url.searchParams.get("path");
      if (!path) return fail(400, "invalid_request");
      const computer = await import("@deniai/one/computer");
      if (url.searchParams.get("download") !== "1")
        return json(await computer.readWorkspaceFile(userId, path));
      const file = await computer.readWorkspaceBytes(userId, path);
      return new Response(new Uint8Array(file.data), {
        headers: {
          // Never rendered by the browser: a file One wrote is untrusted content.
          "Content-Type": "application/octet-stream",
          "Content-Disposition": attachment(file.path),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
  },
};

const routes = Object.entries(handlers).map(([pattern, methods]) => ({
  parts: pattern.split("/"),
  methods,
}));

function match(path: string[]) {
  for (const route of routes) {
    if (route.parts.length !== path.length) continue;
    const params: string[] = [];
    const matched = route.parts.every((part, index) => {
      const value = path[index]!;
      if (!part.startsWith(":")) return part === value;
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(value)) return false;
      params.push(value);
      return true;
    });
    if (matched) return { methods: route.methods, params };
  }
  return null;
}

function publicOrigin(request: Request) {
  return new URL(env.NEXT_PUBLIC_BETTER_AUTH_URL || request.url).origin;
}

/**
 * GET connections/oauth/callback: an app's authorization page sends the browser back here.
 * The result is handed to the Apps page as a query parameter.
 */
async function oauthCallback(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const origin = publicOrigin(request);
  const back = new URL("/one/apps", origin);
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.session?.userId;
  if (!userId || session?.user?.isAnonymous)
    return Response.redirect(new URL(signInPath("/one/apps"), origin).toString(), 302);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  try {
    if (!ensureOneConfigured().ok) throw new Error("Deni One is not configured.");
    if (!state || !code) throw new Error("The app refused the sign-in. Start again.");
    const { finishSignIn } = await import("@deniai/one/connections");
    back.searchParams.set("connected", (await finishSignIn(userId, { state, code })).id);
  } catch (error) {
    back.searchParams.set(
      "error",
      (error instanceof Error ? error.message : String(error)).slice(0, 300),
    );
  }
  return Response.redirect(back.toString(), 302);
}

/** Entry point of `/api/one/<splat>`. */
export async function handleOneApi(request: Request, splat: string): Promise<Response> {
  if (!env.ONE_ENABLED) return fail(404, "one_disabled");
  let path: string[];
  try {
    path = splat.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return fail(400, "invalid_request");
  }
  const method = request.method.toUpperCase() as Method;
  if (path.join("/") === "connections/oauth/callback" && method === "GET")
    return oauthCallback(request);
  const found = match(path);
  if (!found) return fail(404, "not_found");
  const handler = found.methods[method];
  if (!handler) return fail(405, "method_not_allowed");
  if (method !== "GET") {
    const rejected = guardMutationRequest(request);
    if (rejected) return rejected;
  }
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.session?.userId;
  if (!userId) return fail(401, "unauthorized");
  // One keeps a memory, files and schedules per account and spends its shared pool.
  if (session?.user?.isAnonymous) return fail(403, "guest_account");
  if (!ensureOneConfigured().ok) return fail(503, "one_unconfigured");
  try {
    return await handler(
      {
        request,
        url: new URL(request.url),
        userId,
        locale: getPreferredLocale() === "ja" ? "ja" : "en",
        origin: publicOrigin(request),
      },
      found.params,
    );
  } catch (error) {
    const { isOneError } = await import("@deniai/one/errors");
    if (isOneError(error)) return fail(error.status, error.code, error.message);
    console.error("[one api]", method, path.join("/"), error);
    return fail(500, "internal_error");
  }
}
