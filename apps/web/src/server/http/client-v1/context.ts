import type { ClientErrorCode } from "@deniai/client-contract";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { readRequestJson, RequestBodyTooLargeError } from "@/lib/request-body";
import type { RequestSession } from "@/lib/request-session.server";

/** Shared plumbing of the native client API handlers (`router.ts`). */

export type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export type ClientRequestContext = {
  request: Request;
  session: RequestSession;
  userId: string;
  url: URL;
};

export type Handler = (context: ClientRequestContext, params: string[]) => Promise<Response>;

const BODY_LIMIT_BYTES = 64 * 1024;

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function clientJson<T>(body: T, status = 200, headers: HeadersInit = {}) {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function clientError(
  status: number,
  code: ClientErrorCode,
  message: string,
  headers: HeadersInit = {},
) {
  return clientJson({ error: code, code, message }, status, headers);
}

export class ClientRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: ClientErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export async function readBody<S extends z.ZodType>(
  request: Request,
  schema: S,
  limitBytes = BODY_LIMIT_BYTES,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await readRequestJson(request, limitBytes);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      throw new ClientRequestError(413, "invalid_request", "Request body is too large");
    }
    throw new ClientRequestError(400, "invalid_request", "Invalid JSON body");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ClientRequestError(400, "invalid_request", parsed.error.issues[0]?.message ?? "");
  }
  return parsed.data;
}

export function readQuery<S extends z.ZodType>(url: URL, schema: S): z.output<S> {
  const parsed = schema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    throw new ClientRequestError(400, "invalid_request", parsed.error.issues[0]?.message ?? "");
  }
  return parsed.data;
}

export const TRPC_STATUS: Partial<Record<TRPCError["code"], [number, ClientErrorCode]>> = {
  BAD_REQUEST: [400, "invalid_request"],
  UNAUTHORIZED: [401, "unauthorized"],
  FORBIDDEN: [403, "forbidden"],
  NOT_FOUND: [404, "not_found"],
  // A feature the account or deployment does not have (team plan, memory, a full list).
  PRECONDITION_FAILED: [403, "forbidden"],
  TOO_MANY_REQUESTS: [429, "rate_limited"],
};

/** tRPC puts a failed input's zod issues, serialized, in `message`; return the first issue's text. */
export function trpcErrorMessage(error: TRPCError): string {
  const issues = (error.cause as { issues?: { message?: unknown }[] } | undefined)?.issues;
  const first = Array.isArray(issues) ? issues[0]?.message : undefined;
  return typeof first === "string" ? first : error.message;
}

export async function caller(context: ClientRequestContext) {
  const [{ appRouter }, { db }, { requestCountry }] = await Promise.all([
    import("@/server/api/root"),
    import("@/db/drizzle"),
    import("@/lib/plan-currency"),
  ]);
  return appRouter.createCaller({
    db,
    session: context.session,
    country: requestCountry(context.request.headers),
  });
}

export function isoDate(value: Date | string | null | undefined): string {
  return new Date(value ?? 0).toISOString();
}
