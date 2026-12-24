import { randomBytes } from "node:crypto";
import { oneConnections, oneOauthStates } from "@deniai/db";
import { and, asc, eq, lt, sql } from "drizzle-orm";

import type {
  OneCatalogEntry,
  OneConnection,
  OneConnectionInput,
  OneConnectionTool,
} from "./contract";
import { errorMessage, isOneError, OneError } from "./errors";
import { createId } from "./ids";
import {
  forgetMcpSession,
  McpAuthError,
  McpRequestError,
  mcpCallTool,
  mcpListTools,
  type McpTarget,
  type McpTool,
} from "./mcp";
import { assertPublicUrl } from "./net";
import { beginOAuth, exchangeCode, refreshTokens, tokenExpiring, type OneOAuth } from "./oauth";
import { db, oneLogger } from "./runtime";
import { decryptSecret, encryptSecret } from "./secrets";

/**
 * Connected apps: remote MCP servers the agent can read from and act in. A connection
 * signs in with OAuth (the catalog apps) or carries a bearer token (a custom server).
 * Tokens and secrets are stored encrypted and never returned.
 */

const MAX_CONNECTIONS = 20;
const MAX_NAME_LENGTH = 60;
const SIGN_IN_LIFETIME_MS = 15 * 60_000;
const TOOLS_CACHE_MS = 5 * 60_000;
/** What the model sees of one tool result. */
const RESULT_LIMIT = 30_000;

/**
 * Well-known remote MCP servers that sign in with OAuth and let a client register itself.
 * Apps that need a client registered by hand (Slack) are left out: they cannot be
 * connected with one click.
 */
const CATALOG: readonly OneCatalogEntry[] = [
  {
    id: "notion",
    name: "Notion",
    url: "https://mcp.notion.com/mcp",
    category: "productivity",
    description: {
      en: "Search, read and update pages and databases in your workspace.",
      ja: "ワークスペースのページやデータベースを検索、閲覧、更新します。",
    },
    docsUrl: "https://developers.notion.com/guides/mcp/overview",
    auth: "oauth",
  },
  {
    id: "linear",
    name: "Linear",
    url: "https://mcp.linear.app/mcp",
    category: "productivity",
    description: {
      en: "Find, create and update issues, projects and comments.",
      ja: "イシュー、プロジェクト、コメントを検索、作成、更新します。",
    },
    docsUrl: "https://linear.app/docs/mcp",
    auth: "oauth",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    url: "https://mcp.atlassian.com/v1/mcp",
    category: "productivity",
    description: {
      en: "Work with Jira issues and Confluence pages.",
      ja: "Jira の課題と Confluence のページを扱います。",
    },
    docsUrl:
      "https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/",
    auth: "oauth",
  },
  {
    id: "canva",
    name: "Canva",
    url: "https://mcp.canva.com/mcp",
    category: "productivity",
    description: {
      en: "Find your designs and create new ones.",
      ja: "デザインを検索し、新しいデザインを作成します。",
    },
    docsUrl: "https://www.canva.com/help/mcp-agent-setup/",
    auth: "oauth",
  },
  {
    id: "intercom",
    name: "Intercom",
    url: "https://mcp.intercom.com/mcp",
    category: "communication",
    description: {
      en: "Look up customer conversations and contacts.",
      ja: "顧客との会話と連絡先を調べます。",
    },
    docsUrl: "https://developers.intercom.com/docs/guides/mcp",
    auth: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    url: "https://mcp.sentry.dev/mcp",
    category: "development",
    description: {
      en: "Look into errors, issues and releases of your projects.",
      ja: "プロジェクトのエラー、イシュー、リリースを調べます。",
    },
    docsUrl: "https://mcp.sentry.dev/",
    auth: "oauth",
  },
  {
    id: "stripe",
    name: "Stripe",
    url: "https://mcp.stripe.com",
    category: "data",
    description: {
      en: "Look up customers, payments, invoices and subscriptions.",
      ja: "顧客、支払い、請求書、サブスクリプションを調べます。",
    },
    docsUrl: "https://docs.stripe.com/mcp",
    auth: "oauth",
  },
];

export function connectionCatalog(): OneCatalogEntry[] {
  return [...CATALOG];
}

type ConnectionRow = typeof oneConnections.$inferSelect;

function decodeOAuth(value: string | null): OneOAuth | null {
  if (!value) return null;
  try {
    return JSON.parse(decryptSecret(value)) as OneOAuth;
  } catch {
    // Written with another key (the deployment's key changed): the person signs in again.
    return null;
  }
}

function toConnection(row: ConnectionRow): OneConnection {
  const auth = row.oauth ? "oauth" : row.secret ? "secret" : "none";
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    catalogId: row.catalogId,
    enabled: row.enabled,
    auth,
    signedIn: auth !== "oauth" || Boolean(decodeOAuth(row.oauth)?.accessToken),
    alwaysAllow: row.alwaysAllow,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}

const mine = (userId: string, id: string) =>
  and(eq(oneConnections.userId, userId), eq(oneConnections.id, id));

async function connectionRows(userId: string) {
  return db
    .select()
    .from(oneConnections)
    .where(eq(oneConnections.userId, userId))
    .orderBy(asc(oneConnections.createdAt), asc(oneConnections.id));
}

async function connectionRow(userId: string, id: string) {
  const [row] = await db.select().from(oneConnections).where(mine(userId, id)).limit(1);
  if (!row) throw new OneError("not_found", "App not found.");
  return row;
}

export async function listConnections(userId: string): Promise<OneConnection[]> {
  return (await connectionRows(userId)).map(toConnection);
}

const redirectUri = (origin: string) =>
  `${origin.replace(/\/+$/, "")}/api/one/connections/oauth/callback`;

/**
 * Discover the server's sign-in and keep its PKCE verifier for the callback. Null when
 * the server does not use OAuth.
 */
async function beginSignIn(
  userId: string,
  connection: { id: string; url: string; oauth: OneOAuth | null },
  origin: string,
) {
  const state = randomBytes(32).toString("base64url");
  let begun: Awaited<ReturnType<typeof beginOAuth>>;
  try {
    begun = await beginOAuth({
      mcpUrl: connection.url,
      redirectUri: redirectUri(origin),
      state,
      previous: connection.oauth,
    });
  } catch (error) {
    if (isOneError(error)) throw error;
    throw new OneError("connection_failed", errorMessage(error));
  }
  if (!begun) return null;
  const now = new Date();
  // Sign-ins nobody finished are dropped here rather than by a job of their own.
  await db.delete(oneOauthStates).where(lt(oneOauthStates.expiresAt, now));
  await db.insert(oneOauthStates).values({
    state,
    userId,
    connectionId: connection.id,
    payload: encryptSecret(JSON.stringify({ verifier: begun.verifier, oauth: begun.oauth })),
    expiresAt: new Date(now.getTime() + SIGN_IN_LIFETIME_MS),
  });
  return begun;
}

/**
 * Add a catalog app or a custom server. With OAuth the connection is saved signed out and
 * `authorizeUrl` is where to send the browser; `finishSignIn` completes it.
 */
export async function addConnection(
  userId: string,
  input: OneConnectionInput,
  origin: string,
): Promise<{ connection: OneConnection; authorizeUrl?: string }> {
  const entry = input.catalogId ? CATALOG.find((item) => item.id === input.catalogId) : undefined;
  if (input.catalogId && !entry) throw new OneError("invalid_connection", "Unknown app.");
  const name = (entry?.name ?? input.name ?? "").trim();
  if (!name || name.length > MAX_NAME_LENGTH) {
    throw new OneError(
      "invalid_connection",
      `An app needs a name of at most ${MAX_NAME_LENGTH} characters.`,
    );
  }
  const url = (await assertPublicUrl(entry?.url ?? input.url ?? "")).toString();
  const secret = entry ? "" : (input.secret?.trim() ?? "");
  const existing = await connectionRows(userId);
  if (existing.length >= MAX_CONNECTIONS) {
    throw new OneError(
      "invalid_connection",
      `An account can connect at most ${MAX_CONNECTIONS} apps. Remove one first.`,
    );
  }
  // The agent addresses an app by name, so names are unique per account ignoring case.
  if (existing.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
    throw new OneError("invalid_connection", "An app with this name is already connected.");
  }
  const id = createId("app");
  // A server with a bearer token is not asked about OAuth.
  const begun = secret ? null : await beginSignIn(userId, { id, url, oauth: null }, origin);
  const [row] = await db
    .insert(oneConnections)
    .values({
      id,
      userId,
      name,
      url,
      catalogId: entry?.id ?? null,
      secret: secret ? encryptSecret(secret) : null,
      oauth: begun ? encryptSecret(JSON.stringify(begun.oauth)) : null,
    })
    .onConflictDoNothing({ target: [oneConnections.userId, oneConnections.name] })
    .returning();
  if (!row) throw new OneError("invalid_connection", "An app with this name is already connected.");
  return { connection: toConnection(row), ...(begun ? { authorizeUrl: begun.authorizeUrl } : {}) };
}

export async function updateConnection(
  userId: string,
  id: string,
  patch: { enabled?: boolean; alwaysAllow?: Record<string, boolean> },
): Promise<OneConnection> {
  const alwaysAllow =
    patch.alwaysAllow === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(patch.alwaysAllow).filter(
            ([tool, allowed]) => tool.length <= 200 && allowed === true,
          ),
        );
  const [row] = await db
    .update(oneConnections)
    .set({
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(alwaysAllow ? { alwaysAllow } : {}),
      updatedAt: new Date(),
    })
    .where(mine(userId, id))
    .returning();
  if (!row) throw new OneError("not_found", "App not found.");
  return toConnection(row);
}

function forget(connectionId: string) {
  forgetMcpSession(connectionId);
  toolLists.delete(connectionId);
}

export async function removeConnection(userId: string, id: string): Promise<void> {
  const deleted = await db
    .delete(oneConnections)
    .where(mine(userId, id))
    .returning({ id: oneConnections.id });
  if (deleted.length === 0) throw new OneError("not_found", "App not found.");
  await db
    .delete(oneOauthStates)
    .where(and(eq(oneOauthStates.userId, userId), eq(oneOauthStates.connectionId, id)));
  forget(id);
}

/** Sign in (again) to a connection that uses OAuth. */
export async function startSignIn(
  userId: string,
  id: string,
  origin: string,
): Promise<{ authorizeUrl: string }> {
  const row = await connectionRow(userId, id);
  const begun = await beginSignIn(
    userId,
    { id: row.id, url: row.url, oauth: decodeOAuth(row.oauth) },
    origin,
  );
  if (!begun) throw new OneError("invalid_connection", "This app does not need a sign-in.");
  return { authorizeUrl: begun.authorizeUrl };
}

/** The OAuth callback: trade the code for tokens and store them on the connection. */
export async function finishSignIn(
  userId: string,
  params: { state: string; code: string },
): Promise<OneConnection> {
  const expired = () =>
    new OneError("invalid_request", "This sign-in link has expired. Start again.");
  if (!params.state || !params.code) throw expired();
  // Deleting is the lookup: a state answers one callback, whatever comes of it.
  const [pending] = await db
    .delete(oneOauthStates)
    .where(and(eq(oneOauthStates.state, params.state), eq(oneOauthStates.userId, userId)))
    .returning();
  if (!pending || pending.expiresAt.getTime() < Date.now()) throw expired();
  let payload: { verifier: string; oauth: OneOAuth };
  try {
    payload = JSON.parse(decryptSecret(pending.payload)) as typeof payload;
  } catch {
    throw expired();
  }
  await connectionRow(userId, pending.connectionId);
  let oauth: OneOAuth;
  try {
    oauth = await exchangeCode(payload.oauth, { code: params.code, verifier: payload.verifier });
  } catch (error) {
    if (isOneError(error)) throw error;
    throw new OneError("connection_failed", errorMessage(error));
  }
  const [row] = await db
    .update(oneConnections)
    .set({ oauth: encryptSecret(JSON.stringify(oauth)), lastError: null, updatedAt: new Date() })
    .where(mine(userId, pending.connectionId))
    .returning();
  if (!row) throw new OneError("not_found", "App not found.");
  forget(row.id);
  return toConnection(row);
}

/** One refresh at a time per connection: servers that rotate refresh tokens reject a second. */
const refreshes = new Map<string, Promise<OneOAuth | null>>();

function refresh(row: ConnectionRow, oauth: OneOAuth) {
  let pending = refreshes.get(row.id);
  if (!pending) {
    pending = (async () => {
      // Another request or process may have refreshed since this row was read; refreshing
      // again with the token it replaced would revoke the grant.
      const [fresh] = await db
        .select({ oauth: oneConnections.oauth })
        .from(oneConnections)
        .where(mine(row.userId, row.id))
        .limit(1);
      const current = decodeOAuth(fresh?.oauth ?? null) ?? oauth;
      if (current.refreshToken && current.refreshToken !== oauth.refreshToken) return current;
      const next = await refreshTokens(current);
      if (next) {
        await db
          .update(oneConnections)
          .set({ oauth: encryptSecret(JSON.stringify(next)), updatedAt: new Date() })
          .where(mine(row.userId, row.id));
      }
      return next;
    })().finally(() => refreshes.delete(row.id));
    refreshes.set(row.id, pending);
  }
  return pending;
}

const signInAgain = () =>
  new OneError("connection_failed", "This app needs you to sign in again (Apps → Sign in).");

async function authorization(row: ConnectionRow, forceRefresh = false) {
  if (!row.oauth) return row.secret ? `Bearer ${decryptSecret(row.secret)}` : null;
  let oauth = decodeOAuth(row.oauth);
  if (!oauth?.accessToken) throw signInAgain();
  if (forceRefresh || tokenExpiring(oauth)) {
    const next = await refresh(row, oauth);
    if (forceRefresh && !next?.accessToken) throw signInAgain();
    oauth = next ?? oauth;
  }
  if (!oauth.accessToken) throw signInAgain();
  return `Bearer ${oauth.accessToken}`;
}

/** Run a request against the connection's server, refreshing its token once on a 401. */
async function withServer<T>(row: ConnectionRow, run: (target: McpTarget) => Promise<T>) {
  const attempt = async (forceRefresh: boolean) =>
    run({
      url: row.url,
      authorization: await authorization(row, forceRefresh),
      sessionKey: row.id,
    });
  try {
    let result: T;
    try {
      result = await attempt(false);
    } catch (error) {
      if (!(error instanceof McpAuthError) || !row.oauth) throw error;
      forgetMcpSession(row.id);
      result = await attempt(true);
    }
    if (row.lastError) await setLastError(row, null);
    return result;
  } catch (error) {
    // The app answered and refused this one request: not a failing connection.
    if (error instanceof McpRequestError) throw error;
    const failure =
      error instanceof McpAuthError
        ? signInAgain()
        : isOneError(error)
          ? error
          : new OneError("connection_failed", errorMessage(error));
    await setLastError(row, failure.message).catch((cause) =>
      oneLogger().error("[one] save app error", cause),
    );
    throw failure;
  }
}

async function setLastError(row: ConnectionRow, lastError: string | null) {
  await db
    .update(oneConnections)
    .set({ lastError: lastError?.slice(0, 500) ?? null, updatedAt: new Date() })
    .where(mine(row.userId, row.id));
}

/** The last tool list of each connection: approvals read it to tell read-only tools apart. */
const toolLists = new Map<string, { at: number; tools: McpTool[] }>();

async function toolsOf(row: ConnectionRow, options: { fresh?: boolean } = {}) {
  const cached = toolLists.get(row.id);
  if (cached && !options.fresh && Date.now() - cached.at < TOOLS_CACHE_MS) return cached.tools;
  const tools = await withServer(row, mcpListTools);
  toolLists.set(row.id, { at: Date.now(), tools });
  return tools;
}

function toTool(tool: McpTool): OneConnectionTool {
  return {
    name: tool.name,
    title: tool.title ?? tool.annotations?.title ?? null,
    description: tool.description ?? null,
    readOnly: tool.annotations?.readOnlyHint === true,
  };
}

/** The tools of a connection, asked from its server now. */
export async function listConnectionTools(
  userId: string,
  id: string,
): Promise<OneConnectionTool[]> {
  const row = await connectionRow(userId, id);
  return (await toolsOf(row, { fresh: true })).map(toTool);
}

/** The enabled connection the agent calls `app` (its name, ignoring case). */
async function appRow(userId: string, app: string) {
  const [row] = await db
    .select()
    .from(oneConnections)
    .where(
      and(
        eq(oneConnections.userId, userId),
        eq(oneConnections.enabled, true),
        sql`lower(${oneConnections.name}) = ${app.trim().toLowerCase()}`,
      ),
    )
    .limit(1);
  if (!row) {
    throw new OneError("not_found", `No connected app is called "${app}". Use listApps first.`);
  }
  return row;
}

const DESCRIPTION_LIMIT = 400;

/**
 * The enabled apps with their tools and input schemas (the `listApps` tool). An app that
 * cannot be reached is listed with its error, so the agent can tell the person.
 */
export async function listApps(userId: string) {
  const rows = (await connectionRows(userId)).filter((row) => row.enabled);
  return Promise.all(
    rows.map(async (row) => {
      try {
        const tools = await toolsOf(row);
        return {
          app: row.name,
          tools: tools.map((tool) => ({
            name: tool.name,
            description: (tool.description ?? "").slice(0, DESCRIPTION_LIMIT),
            readOnly: tool.annotations?.readOnlyHint === true,
            inputSchema: tool.inputSchema ?? null,
          })),
        };
      } catch (error) {
        return { app: row.name, error: errorMessage(error), tools: [] };
      }
    }),
  );
}

/**
 * Whether a call runs without asking: the server marks the tool read-only, or the person
 * chose "always allow" for it. An app or tool that cannot be found is not pre-approved.
 */
export async function appCallPreapproved(userId: string, app: string, tool: string) {
  const row = await appRow(userId, app).catch(() => null);
  if (!row) return false;
  if (row.alwaysAllow[tool] === true) return true;
  const tools = await toolsOf(row).catch(() => []);
  return tools.find((item) => item.name === tool)?.annotations?.readOnlyHint === true;
}

/** Call a tool of a connected app (the `callApp` tool). */
export async function callApp(
  userId: string,
  input: { app: string; tool: string; arguments: Record<string, unknown> },
): Promise<string> {
  const row = await appRow(userId, input.app);
  const text = await withServer(row, (target) =>
    mcpCallTool(target, input.tool, input.arguments ?? {}),
  );
  return text.length > RESULT_LIMIT
    ? `${text.slice(0, RESULT_LIMIT)}\n… (${text.length - RESULT_LIMIT} more characters left out)`
    : text;
}

/** Drop what this process remembers of an account's connections (account deletion). */
export async function forgetConnections(userId: string) {
  const rows = await db
    .select({ id: oneConnections.id })
    .from(oneConnections)
    .where(eq(oneConnections.userId, userId));
  for (const row of rows) forget(row.id);
}
