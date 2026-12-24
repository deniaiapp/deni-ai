import type { OneErrorCode } from "./contract";

const STATUS: Record<OneErrorCode, number> = {
  unauthorized: 401,
  guest_account: 403,
  one_disabled: 404,
  one_unconfigured: 503,
  llm_unconfigured: 503,
  usage_limit: 402,
  rate_limited: 429,
  busy: 409,
  not_found: 404,
  invalid_request: 400,
  invalid_schedule: 400,
  invalid_timezone: 400,
  invalid_connection: 400,
  connection_failed: 502,
  computer_unavailable: 503,
  file_unavailable: 404,
  method_not_allowed: 405,
  internal_error: 500,
};

/**
 * A failure the caller is expected to handle: the API answers `{ error: code, message }`
 * with `status`, and a tool reports `message` to the model. Anything else that is thrown
 * is a bug or an outage.
 */
export class OneError extends Error {
  readonly code: OneErrorCode;
  readonly status: number;

  constructor(code: OneErrorCode, message: string, status: number = STATUS[code]) {
    super(message);
    this.name = "OneError";
    this.code = code;
    this.status = status;
  }
}

/** By shape, not `instanceof`: a dev server can load this module twice. */
export function isOneError(error: unknown): error is OneError {
  const value = error as { name?: unknown; code?: unknown; status?: unknown } | null;
  return (
    value?.name === "OneError" && typeof value.code === "string" && typeof value.status === "number"
  );
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
