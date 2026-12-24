import { randomUUID } from "node:crypto";

import { publicFetch } from "./net";

/**
 * A small Model Context Protocol client for remote servers over streamable HTTP: one
 * JSON-RPC request per POST, answered as JSON or as a server-sent event stream. It knows
 * nothing about accounts or credentials; ./connections.ts supplies them.
 */

export const MCP_PROTOCOL_VERSION = "2025-11-25";
const CLIENT_INFO = { name: "Deni One", version: "1.0.0" };
/** A response larger than this is not read into memory. */
const RESPONSE_LIMIT = 5_000_000;
const TOOL_PAGES = 10;

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { title?: string; readOnlyHint?: boolean };
};

export type McpTarget = {
  url: string;
  /** The `Authorization` header value, or null for a server without credentials. */
  authorization: string | null;
  /** Names this connection's session in the cache (the connection id). */
  sessionKey: string;
};

/** The server answered 401: the credentials are missing, expired or revoked. */
export class McpAuthError extends Error {
  constructor() {
    super("The app asked to sign in again.");
    this.name = "McpAuthError";
  }
}

/**
 * The server was reached and said no to this request (bad arguments, a tool that failed).
 * The connection itself is fine.
 */
export class McpRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpRequestError";
  }
}

type RpcMessage = { id?: unknown; result?: unknown; error?: { message?: string } };

/** Session ids the servers handed out, per connection. Lost on restart; then we initialize again. */
const sessions = new Map<string, string>();

export function forgetMcpSession(sessionKey: string) {
  sessions.delete(sessionKey);
}

function answerTo(payload: unknown, id: string): RpcMessage | null {
  const messages = Array.isArray(payload) ? payload : [payload];
  // A stream can carry the server's own requests and notifications before the answer.
  const message = messages.find(
    (item): item is RpcMessage =>
      typeof item === "object" && item !== null && (item as RpcMessage).id === id,
  );
  return message ?? null;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("The app sent a response that could not be read.");
  }
}

/** The JSON-RPC answer to request `id` in a JSON body or an event stream. */
async function readAnswer(response: Response, id: string): Promise<RpcMessage | null> {
  if (!response.body) return null;
  const isStream = (response.headers.get("content-type") ?? "").includes("text/event-stream");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let read = 0;
  const eventAnswer = (event: string) => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    return data ? answerTo(parse(data), id) : null;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.length;
    if (read > RESPONSE_LIMIT) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The app's response is too large.");
    }
    buffer += value;
    if (!isStream) continue;
    for (;;) {
      const boundary = buffer.match(/\r?\n\r?\n/);
      if (!boundary || boundary.index === undefined) break;
      const event = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      const answer = eventAnswer(event);
      if (answer) {
        // The server may keep the stream open for notifications; the answer is all we need.
        await reader.cancel().catch(() => undefined);
        return answer;
      }
    }
  }
  if (isStream) return eventAnswer(buffer);
  return buffer.trim() ? answerTo(parse(buffer), id) : null;
}

async function post(target: McpTarget, body: Record<string, unknown>) {
  const headers: Record<string, string> = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
  };
  if (target.authorization) headers.Authorization = target.authorization;
  const session = sessions.get(target.sessionKey);
  // The version header belongs to requests after `initialize`, which negotiates it.
  if (session !== undefined) headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION;
  if (session) headers["Mcp-Session-Id"] = session;
  const response = await publicFetch(target.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", ...body }),
  });
  if (response.status === 401) {
    await response.body?.cancel().catch(() => undefined);
    throw new McpAuthError();
  }
  return response;
}

async function call(target: McpTarget, method: string, params: unknown): Promise<unknown> {
  const id = randomUUID();
  const response = await post(target, { id, method, params });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const error = new Error(`The app answered with an error (${response.status}).`);
    (error as { status?: number }).status = response.status;
    throw error;
  }
  const session = response.headers.get("mcp-session-id");
  if (session) sessions.set(target.sessionKey, session);
  const answer = await readAnswer(response, id);
  if (!answer) throw new Error("The app did not answer the request.");
  if (answer.error) {
    throw new McpRequestError(answer.error.message || "The app refused the request.");
  }
  return answer.result;
}

async function initialize(target: McpTarget) {
  await call(target, "initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: CLIENT_INFO,
  });
  // Some servers answer nothing useful to this notification; it must not fail the request.
  await post(target, { method: "notifications/initialized" })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** One request to the server, initializing the session first when there is none. */
export async function mcpRequest(
  target: McpTarget,
  method: string,
  params: unknown = {},
): Promise<unknown> {
  if (!sessions.has(target.sessionKey)) {
    await initialize(target);
    // A server without sessions hands out no id; remember that it is initialized anyway.
    if (!sessions.has(target.sessionKey)) sessions.set(target.sessionKey, "");
  }
  try {
    return await call(target, method, params);
  } catch (error) {
    // 404 with a session id means the server dropped the session: start a new one, once.
    if ((error as { status?: number }).status !== 404 || !sessions.get(target.sessionKey)) {
      throw error;
    }
    sessions.delete(target.sessionKey);
    await initialize(target);
    return call(target, method, params);
  }
}

/** Every tool the server offers (following its pagination a bounded number of pages). */
export async function mcpListTools(target: McpTarget): Promise<McpTool[]> {
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < TOOL_PAGES; page++) {
    const result = (await mcpRequest(target, "tools/list", cursor ? { cursor } : {})) as {
      tools?: McpTool[];
      nextCursor?: string;
    } | null;
    if (Array.isArray(result?.tools)) {
      tools.push(...result.tools.filter((tool) => typeof tool?.name === "string"));
    }
    cursor = result?.nextCursor || undefined;
    if (!cursor) break;
  }
  return tools;
}

type McpContent = { type?: string; text?: string };

/** Call a tool and return what it said as text. A tool-level error is thrown. */
export async function mcpCallTool(
  target: McpTarget,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const result = (await mcpRequest(target, "tools/call", { name, arguments: args })) as {
    content?: McpContent[];
    structuredContent?: unknown;
    isError?: boolean;
  } | null;
  const parts = (result?.content ?? []).map((item) =>
    item.type === "text" && typeof item.text === "string"
      ? item.text
      : `[${item.type ?? "content"} not shown]`,
  );
  const text =
    parts.join("\n").trim() ||
    (result?.structuredContent === undefined ? "" : JSON.stringify(result.structuredContent));
  if (result?.isError) throw new McpRequestError(text || "The app reported an error.");
  return text || "(The app returned nothing.)";
}
