import { CHAT_SCOPE } from "@deniai/auth/oauth";
import {
  type BootstrapResponse,
  CLIENT_HEADER,
  type ChatDetail,
  type ChatListResponse,
  type ChatStatus,
  type ChatTranscript,
  type ClientModel,
  type DeleteAllChatsResponse,
  type MessageWindow,
  type ModelsResponse,
  type PlanSummary,
  chatListQuerySchema,
  compareVersions,
  createChatBodySchema,
  olderMessagesQuerySchema,
  parseClientHeader,
  preferredModelBodySchema,
  updateChatBodySchema,
} from "@deniai/client-contract";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { env } from "@/env";
import { guardMutationRequest } from "@/lib/mutation-request";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRequestSession } from "@/lib/request-session.server";
import {
  continueComparison,
  createComparison,
  deleteComparison,
  getComparison,
  listComparisons,
  replaceComparison,
} from "./comparisons";
import {
  caller,
  clientError,
  clientJson,
  ClientRequestError,
  type ClientRequestContext,
  type Handler,
  isoDate,
  type Method,
  NO_STORE,
  readBody,
  readQuery,
  TRPC_STATUS,
  trpcErrorMessage,
} from "./context";
import {
  addMemoryItem,
  clearMemoryItems,
  deleteMemoryItem,
  getMemory,
  putMemoryProfile,
} from "./memory";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  projectChats,
  updateProject,
} from "./projects";

/**
 * The native client API (`/api/client/v1/*`) used by Deni AI Desktop,
 * dispatched here from the catch-all route `src/routes/api/client/v1/$.ts`.
 * Request and response shapes are `@deniai/client-contract`; change them there
 * first. Chat operations go through the tRPC routers (`createCaller`) so the
 * rules live in one place; this layer only adapts them to plain JSON over REST.
 *
 * Credentials: an OAuth access token with the `chat` scope
 * (`Authorization: Bearer`), or the browser session. Sending and stopping
 * messages and attachments stay on `/api/chat`, `/api/chat/stop` and
 * `/api/upload-attachment`, which accept the same token.
 *
 * `/api/client/v1/run/*` hands the request to the Run API (`../run/router.ts`),
 * which keeps its own shapes; only {@link isNativeRunPath} paths are reachable, so
 * connected apps and the Discord link stay with the browser session.
 */

/** Per-user budget across every endpoint; the desktop client polls status once a second while generating. */
const RATE_LIMIT = { windowMs: 60_000, maxRequests: 300 };
function toChatDetail(page: {
  id: string;
  title: string | null;
  projectId: string | null;
  projectName: string | null;
  model: string | null;
  messages: unknown[];
  oldestIndex: number;
  hasMore: boolean;
}): ChatDetail {
  return {
    id: page.id,
    title: page.title,
    projectId: page.projectId,
    projectName: page.projectName,
    model: page.model,
    messages: page.messages as ChatDetail["messages"],
    oldestIndex: page.oldestIndex,
    hasMore: page.hasMore,
  };
}

/** Whether the requesting client is older than `DESKTOP_MIN_CLIENT_VERSION`. */
export function isClientUpdateRequired(
  headerValue: string | null,
  minVersion: string | null | undefined = env.DESKTOP_MIN_CLIENT_VERSION,
): boolean {
  if (!minVersion) return false;
  const identity = parseClientHeader(headerValue);
  // Browsers and tools without the header are not desktop clients to retire.
  if (!identity) return false;
  return compareVersions(identity.version, minVersion) < 0;
}

async function planSummary(userId: string): Promise<PlanSummary> {
  const { getUsageSummary } = await import("@/lib/usage");
  const usage = await getUsageSummary({ userId, isAnonymous: false });
  return {
    tier: usage.tier,
    hasVerifiedPaymentMethod: usage.hasVerifiedPaymentMethod,
    maxMode: usage.maxModeEnabled,
    maxModeAvailable:
      usage.maxModeEligible && !usage.maxModeEnabled && (usage.maxModeCredits ?? 0) > 0,
    signupLimited: usage.signupLimited,
    pool: usage.pool
      ? {
          limit: usage.pool.limit,
          used: usage.pool.used,
          periodEnd: isoDate(usage.pool.periodEnd),
        }
      : null,
  };
}

async function getUsage({ userId }: ClientRequestContext) {
  return clientJson(await planSummary(userId));
}

async function bootstrap({ session, userId, request }: ClientRequestContext) {
  const [{ getPlatformCapabilities }, api] = await Promise.all([
    import("@/lib/platform-capabilities.server"),
    caller({ session, userId, request, url: new URL(request.url) }),
  ]);
  const [plan, preferences] = await Promise.all([planSummary(userId), api.preferences.get()]);
  const { features } = getPlatformCapabilities();
  const origin = new URL(env.NEXT_PUBLIC_BETTER_AUTH_URL).origin;
  const body: BootstrapResponse = {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image ?? null,
    },
    plan,
    features: {
      webSearch: features.webSearch,
      memory: features.memory,
      billing: features.billing,
      run: features.run,
      runReadOnly: env.RUN_READ_ONLY,
    },
    preferences: { preferredModel: preferences.preferredModel },
    client: {
      minVersion: env.DESKTOP_MIN_CLIENT_VERSION ?? null,
      updateRequired: isClientUpdateRequired(request.headers.get(CLIENT_HEADER)),
    },
    links: {
      web: `${origin}/chat`,
      settings: `${origin}/settings`,
      billing: `${origin}/settings/billing`,
    },
  };
  return clientJson(body);
}

async function listModels({ userId }: ClientRequestContext) {
  const [{ getUsageSummary }, { getPlatformCapabilities }, { isModelProviderAvailable }, ai] =
    await Promise.all([
      import("@/lib/usage"),
      import("@/lib/platform-capabilities.server"),
      import("@/lib/platform-capabilities"),
      import("@deniai/ai/models"),
    ]);
  const usage = await getUsageSummary({ userId, isAnonymous: false });
  const capabilities = getPlatformCapabilities();
  const proModeAllowed = ai.isProModeAllowedForAccount(usage.tier);
  const models: ClientModel[] = ai
    .getModelsForPlanTier(usage.tier, usage.hasVerifiedPaymentMethod)
    .filter((model) => isModelProviderAvailable(capabilities, model.provider ?? model.author))
    .map((model) => {
      const promotion = ai.getUsagePromotion(model.value);
      return {
        id: model.value,
        name: model.name,
        author: model.author,
        description: model.description ?? null,
        featured: Boolean(model.featured),
        efforts: model.efforts ? [...model.efforts] : [],
        contextWindow: model.contextWindow ?? null,
        usageTier: model.usageTier ?? 1,
        supportsProMode: Boolean(model.supportsProMode) && proModeAllowed,
        supportsFastMode: Boolean(model.supportsFastMode),
        retiresOn: model.deprecation?.date ?? null,
        deprecation: model.deprecation
          ? {
              date: model.deprecation.date,
              kind: model.deprecation.kind,
              tentative: Boolean(model.deprecation.tentative),
            }
          : null,
        promotion: promotion
          ? {
              percentOff: Math.round((1 - promotion.factor) * 100),
              endsAt: isoDate(promotion.endsAt),
            }
          : null,
        legacy: model.default === false,
      };
    });
  const preferred = models.find((model) => model.id === ai.defaultModel.value) ?? models[0];
  const body: ModelsResponse = {
    defaultModel: preferred?.id ?? ai.defaultModel.value,
    models,
  };
  return clientJson(body);
}

async function listChats({ userId, url }: ClientRequestContext) {
  const { limit, cursor } = readQuery(url, chatListQuerySchema);
  const [{ db }, { chats }] = await Promise.all([import("@/db/drizzle"), import("@/db/schema")]);
  // The cursor is the id of the last chat of the previous page; comparing
  // against its stored (microsecond) timestamp in SQL keeps pages exact.
  const after = cursor
    ? sql`(${chats.updated_at}, ${chats.id}) < (select c.updated_at, c.id from chats c where c.id = ${cursor} and c.user_id = ${userId})`
    : undefined;
  const rows = await db
    .select({
      id: chats.id,
      title: chats.title,
      projectId: chats.projectId,
      pinned: chats.pinned,
      folder: chats.folder,
      tags: chats.tags,
      createdAt: chats.created_at,
      updatedAt: chats.updated_at,
    })
    .from(chats)
    .where(after ? and(eq(chats.uid, userId), after) : eq(chats.uid, userId))
    .orderBy(desc(chats.updated_at), desc(chats.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const body: ChatListResponse = {
    chats: page.map((row) => ({
      id: row.id,
      title: row.title,
      projectId: row.projectId,
      pinned: row.pinned,
      folder: row.folder,
      tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === "string") : [],
      createdAt: isoDate(row.createdAt),
      updatedAt: isoDate(row.updatedAt),
    })),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
  return clientJson(body);
}

async function createChat(context: ClientRequestContext) {
  const body = await readBody(context.request, createChatBodySchema);
  const api = await caller(context);
  const page = await api.chat.ensureChat({ id: body.id, projectId: body.projectId ?? null });
  return clientJson(toChatDetail(page));
}

async function getChat(context: ClientRequestContext, [id]: string[]) {
  const page = await (await caller(context)).chat.getChatPage({ id: id! });
  if (!page) return clientError(404, "not_found", "Chat not found");
  return clientJson(toChatDetail(page));
}

async function updateChat(context: ClientRequestContext, [id]: string[]) {
  const { model, ...fields } = await readBody(context.request, updateChatBodySchema);
  const api = await caller(context);
  if (Object.keys(fields).length > 0) await api.chat.updateChat({ id: id!, ...fields });
  if (model !== undefined) await api.chat.setChatModel({ id: id!, model });
  return getChat(context, [id!]);
}

async function deleteChat(context: ClientRequestContext, [id]: string[]) {
  await (await caller(context)).chat.deleteChat({ id: id! });
  return new Response(null, { status: 204, headers: NO_STORE });
}

async function deleteAllChats(context: ClientRequestContext) {
  const body: DeleteAllChatsResponse = await (await caller(context)).chat.deleteAllChats();
  return clientJson(body);
}

async function chatTranscript(context: ClientRequestContext, [id]: string[]) {
  const messages = await (await caller(context)).chat.getChatTranscript({ id: id! });
  const body: ChatTranscript = { messages: messages as unknown as ChatTranscript["messages"] };
  return clientJson(body);
}

async function olderMessages(context: ClientRequestContext, [id]: string[]) {
  const { before, limit } = readQuery(context.url, olderMessagesQuerySchema);
  const window = await (
    await caller(context)
  ).chat.getOlderMessages({
    id: id!,
    beforeIndex: before,
    limit,
  });
  const body: MessageWindow = {
    messages: window.messages as MessageWindow["messages"],
    oldestIndex: window.oldestIndex,
    hasMore: window.hasMore,
  };
  return clientJson(body);
}

async function chatStatus(context: ClientRequestContext, [id]: string[]) {
  const status = await (await caller(context)).chat.getChatStatus({ id: id! });
  if (!status) return clientError(404, "not_found", "Chat not found");
  const body: ChatStatus = {
    generating: status.activeGenerationId !== null,
    updatedAt: isoDate(status.updated_at),
  };
  return clientJson(body);
}

async function setPreferredModel(context: ClientRequestContext) {
  const { model } = await readBody(context.request, preferredModelBodySchema);
  const result = await (await caller(context)).preferences.setPreferredModel({ model });
  return clientJson(result);
}

/** Path patterns; `:id` matches one segment. Order matters only for readability. */
const ROUTES: { pattern: string[]; handlers: Partial<Record<Method, Handler>> }[] = [
  { pattern: ["bootstrap"], handlers: { GET: bootstrap } },
  { pattern: ["usage"], handlers: { GET: getUsage } },
  { pattern: ["models"], handlers: { GET: listModels } },
  { pattern: ["chats"], handlers: { GET: listChats, POST: createChat, DELETE: deleteAllChats } },
  { pattern: ["chats", ":id"], handlers: { GET: getChat, PATCH: updateChat, DELETE: deleteChat } },
  { pattern: ["chats", ":id", "messages"], handlers: { GET: olderMessages } },
  { pattern: ["chats", ":id", "status"], handlers: { GET: chatStatus } },
  { pattern: ["chats", ":id", "transcript"], handlers: { GET: chatTranscript } },
  { pattern: ["preferences", "model"], handlers: { PUT: setPreferredModel } },
  { pattern: ["projects"], handlers: { GET: listProjects, POST: createProject } },
  {
    pattern: ["projects", ":id"],
    handlers: { GET: getProject, PATCH: updateProject, DELETE: deleteProject },
  },
  { pattern: ["projects", ":id", "chats"], handlers: { GET: projectChats } },
  { pattern: ["memory"], handlers: { GET: getMemory } },
  { pattern: ["memory", "profile"], handlers: { PUT: putMemoryProfile } },
  { pattern: ["memory", "items"], handlers: { POST: addMemoryItem, DELETE: clearMemoryItems } },
  { pattern: ["memory", "items", ":id"], handlers: { DELETE: deleteMemoryItem } },
  { pattern: ["comparisons"], handlers: { GET: listComparisons, POST: createComparison } },
  { pattern: ["comparisons", "continue"], handlers: { POST: continueComparison } },
  {
    pattern: ["comparisons", ":id"],
    handlers: { GET: getComparison, PUT: replaceComparison, DELETE: deleteComparison },
  },
];

/** Resources of the Run API a native client may use. */
const NATIVE_RUN_RESOURCES = new Set([
  "status",
  "state",
  "teammates",
  "threads",
  "chat",
  "group-chat",
  "attachments",
  "jobs",
  "notifications",
  "artifacts",
  "skills",
  "routines",
  "computer",
]);

export function isNativeRunPath(segments: string[]) {
  return segments[0] === "run" && NATIVE_RUN_RESOURCES.has(segments[1] ?? "");
}

export function matchClientRoute(segments: string[]) {
  for (const route of ROUTES) {
    if (route.pattern.length !== segments.length) continue;
    const params: string[] = [];
    const matches = route.pattern.every((part, index) => {
      const segment = segments[index]!;
      if (part.startsWith(":")) {
        let decoded: string;
        try {
          decoded = decodeURIComponent(segment);
        } catch {
          return false;
        }
        params.push(decoded);
        return decoded.length > 0 && decoded.length <= 200;
      }
      return part === segment;
    });
    if (matches) return { handlers: route.handlers, params };
  }
  return null;
}

export async function handleClientApi(request: Request, splat: string): Promise<Response> {
  const url = new URL(request.url);
  const segments = splat.split("/").filter(Boolean);
  const isRun = isNativeRunPath(segments);
  const route = isRun ? null : matchClientRoute(segments);
  if (!route && !isRun) return clientError(404, "not_found", "Unknown endpoint");
  const method = request.method.toUpperCase() as Method;
  const handler = route?.handlers[method];
  if (route && !handler) {
    return clientError(405, "method_not_allowed", "Method not allowed", {
      Allow: Object.keys(route.handlers).join(", "),
    });
  }

  const session = await getRequestSession(request, { bearerScope: CHAT_SCOPE });
  if (!session?.session) return clientError(401, "unauthorized", "Sign in again");
  if (session.user.isAnonymous) {
    return clientError(403, "forbidden", "Guest accounts cannot use the client API");
  }
  // A browser session needs the same-origin checks as every other mutation;
  // a bearer token is not sent by the browser on its own.
  if (method !== "GET" && session.credential === "cookie") {
    const rejected = guardMutationRequest(request);
    if (rejected) return rejected;
  }
  // The Run API reads its own bodies (one of them multipart).
  if (!isRun && method !== "GET" && method !== "DELETE") {
    const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (type !== "application/json") {
      return clientError(415, "invalid_request", "Send application/json");
    }
  }
  const isBootstrap = splat.replace(/\/+$/, "") === "bootstrap";
  if (!isBootstrap && isClientUpdateRequired(request.headers.get(CLIENT_HEADER))) {
    return clientError(426, "client_update_required", "Update Deni AI Desktop to continue");
  }

  const userId = session.session.userId;
  const limit = await checkRateLimit({ key: `client-v1:${userId}`, ...RATE_LIMIT });
  if (!limit.allowed) {
    return clientError(429, "rate_limited", "Too many requests", {
      "Retry-After": String(limit.retryAfter),
    });
  }

  if (!route || !handler) {
    const { handleRunApi } = await import("@/server/http/run/router");
    return handleRunApi(request, segments.slice(1).join("/"), { userId });
  }

  try {
    return await handler({ request, session, userId, url }, route.params);
  } catch (error) {
    if (error instanceof ClientRequestError) {
      return clientError(error.status, error.code, error.message);
    }
    if (error instanceof TRPCError) {
      const mapped = TRPC_STATUS[error.code];
      if (mapped) return clientError(mapped[0], mapped[1], trpcErrorMessage(error));
    }
    console.error("[client-v1]", method, splat, error);
    return clientError(500, "internal_error", "Something went wrong");
  }
}
