import { useMemo } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useExtracted } from "use-intl";
import {
  isActiveOneTask,
  type OneCatalogEntry,
  type OneComputer,
  type OneConnection,
  type OneConnectionTool,
  type OneErrorCode,
  type OneFile,
  type OneMessage,
  type OneState,
  type OneTask,
} from "@deniai/one/contract";

/** Client side of the Deni One API (`/api/one/*`, table in `@deniai/one/contract`). */

const ONE_API = "/api/one";

const ONE_ERROR_CODES: readonly OneErrorCode[] = [
  "unauthorized",
  "guest_account",
  "one_disabled",
  "one_unconfigured",
  "llm_unconfigured",
  "usage_limit",
  "rate_limited",
  "busy",
  "not_found",
  "invalid_request",
  "invalid_schedule",
  "invalid_timezone",
  "invalid_connection",
  "connection_failed",
  "computer_unavailable",
  "file_unavailable",
  "method_not_allowed",
  "internal_error",
];

/** Codes that mean One cannot be used at all by this account or on this server. */
export const ONE_UNAVAILABLE_CODES = [
  "unauthorized",
  "guest_account",
  "one_disabled",
  "one_unconfigured",
] as const satisfies readonly OneErrorCode[];
export type OneUnavailableCode = (typeof ONE_UNAVAILABLE_CODES)[number];

/** The contract's code for any value the server (or a proxy in front of it) answered. */
export function toOneErrorCode(value: unknown): OneErrorCode {
  return typeof value === "string" && (ONE_ERROR_CODES as readonly string[]).includes(value)
    ? (value as OneErrorCode)
    : "internal_error";
}

/** A failed One API call: `code` is the server's error code, `detail` its optional message. */
export class OneApiError extends Error {
  constructor(
    public status: number,
    public code: OneErrorCode,
    public detail: string | null = null,
  ) {
    super(code);
    this.name = "OneApiError";
  }
}

export function oneErrorCode(error: unknown): OneErrorCode | null {
  return error instanceof OneApiError ? error.code : null;
}

export function oneUnavailableCode(error: unknown): OneUnavailableCode | null {
  const code = oneErrorCode(error);
  return code && (ONE_UNAVAILABLE_CODES as readonly string[]).includes(code)
    ? (code as OneUnavailableCode)
    : null;
}

/**
 * The error `useChat` reports for `POST chat`: the AI SDK puts the response body in the
 * message, which is the API's `{ error, message? }` JSON when the server refused the turn.
 */
export function parseOneChatError(error: Error): { code: OneErrorCode; detail: string | null } {
  try {
    const body = JSON.parse(error.message) as { error?: unknown; message?: unknown };
    return {
      code: toOneErrorCode(body.error),
      detail: typeof body.message === "string" ? body.message : null,
    };
  } catch {
    return { code: "internal_error", detail: null };
  }
}

export function oneUrl(path: string) {
  return `${ONE_API}/${path}`;
}

export async function oneFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(oneUrl(path), {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: unknown;
      message?: unknown;
    };
    throw new OneApiError(
      response.status,
      toOneErrorCode(body.error),
      typeof body.message === "string" ? body.message : null,
    );
  }
  return (await response.json()) as T;
}

export const oneKeys = {
  all: ["one"] as const,
  state: ["one", "state"] as const,
  conversation: ["one", "conversation"] as const,
  tasks: ["one", "tasks"] as const,
  connections: ["one", "connections"] as const,
  connectionTools: (id: string) => ["one", "connections", id, "tools"] as const,
  computer: (files: boolean) => ["one", "computer", files ? "files" : "status"] as const,
  file: (path: string) => ["one", "computer", "file", path] as const,
};

export type OneConnectionsData = { connections: OneConnection[]; catalog: OneCatalogEntry[] };
export type OneComputerData = { computer: OneComputer; files?: OneFile[] };

/** Requests that will never succeed are not retried. */
function retryOne(failureCount: number, error: unknown) {
  if (error instanceof OneApiError && error.status < 500) return false;
  return failureCount < 2;
}

/** `GET state`. The first call creates the account's agent, so other reads wait for it. */
export function useOneState(options: { refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: oneKeys.state,
    queryFn: ({ signal }) => oneFetch<OneState>("state", { signal }),
    staleTime: 15_000,
    refetchInterval: options.refetchInterval,
    retry: retryOne,
  });
}

/** `GET conversation`, read once per visit: `useChat` owns the messages afterwards. */
export function useOneConversation(options: { enabled: boolean }) {
  return useQuery({
    queryKey: oneKeys.conversation,
    queryFn: ({ signal }) =>
      oneFetch<{ messages: OneMessage[] }>("conversation", { signal }).then(
        (result) => result.messages,
      ),
    enabled: options.enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: retryOne,
  });
}

export const ONE_TASKS_IDLE_MS = 30_000;
export const ONE_TASKS_ACTIVE_MS = 3_000;

/** How often to ask for tasks again: quickly while one is queued or running. */
export function oneTasksInterval(tasks: OneTask[] | undefined) {
  return tasks?.some((task) => isActiveOneTask(task.status))
    ? ONE_TASKS_ACTIVE_MS
    : ONE_TASKS_IDLE_MS;
}

/**
 * Changes whenever a background task ends, including one that started and ended between
 * two polls: the page reloads the conversation when it does.
 */
export function finishedTasksMark(tasks: OneTask[] | undefined) {
  return (tasks ?? [])
    .filter((task) => !isActiveOneTask(task.status))
    .map((task) => `${task.id}:${task.status}`)
    .toSorted()
    .join(",");
}

/** `GET tasks`, polled while the page is open. */
export function useOneTasks(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: oneKeys.tasks,
    queryFn: ({ signal }) =>
      oneFetch<{ tasks: OneTask[] }>("tasks", { signal }).then((result) => result.tasks),
    enabled: options.enabled,
    refetchInterval: (query) => oneTasksInterval(query.state.data),
    retry: retryOne,
  });
}

export function useOneConnections() {
  return useQuery({
    queryKey: oneKeys.connections,
    queryFn: ({ signal }) => oneFetch<OneConnectionsData>("connections", { signal }),
    staleTime: 15_000,
    retry: retryOne,
  });
}

export function useOneConnectionTools(id: string, enabled: boolean) {
  return useQuery({
    queryKey: oneKeys.connectionTools(id),
    queryFn: ({ signal }) =>
      oneFetch<{ tools: OneConnectionTool[] }>(`connections/${encodeURIComponent(id)}/tools`, {
        signal,
      }).then((result) => result.tools),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

/** `GET computer?files=1`: the sandbox status, its recent commands and the workspace. */
export function useOneComputer(options: { enabled: boolean; refetchInterval?: number }) {
  return useQuery({
    queryKey: oneKeys.computer(true),
    queryFn: ({ signal }) => oneFetch<OneComputerData>("computer?files=1", { signal }),
    enabled: options.enabled,
    refetchInterval: options.refetchInterval,
    retry: retryOne,
  });
}

export function oneFilePath(path: string, download = false) {
  return `computer/file?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`;
}

/** `GET computer/file?path=`: a text file of the workspace. */
export function useOneFile(path: string | null) {
  return useQuery({
    queryKey: oneKeys.file(path ?? ""),
    queryFn: ({ signal }) =>
      oneFetch<{ path: string; content: string }>(oneFilePath(path ?? ""), { signal }),
    enabled: path !== null,
    staleTime: 0,
    retry: false,
  });
}

/** Cache helpers: write an answer of the API into the cache, or ask for everything again. */
export function useOneCache() {
  const queryClient = useQueryClient();
  return useMemo(() => createOneCache(queryClient), [queryClient]);
}

function createOneCache(queryClient: QueryClient) {
  return {
    setState: (state: OneState) => queryClient.setQueryData(oneKeys.state, state),
    patchState: (patch: Partial<OneState>) =>
      queryClient.setQueryData<OneState>(oneKeys.state, (current) =>
        current ? { ...current, ...patch } : current,
      ),
    setTasks: (update: (tasks: OneTask[]) => OneTask[]) =>
      queryClient.setQueryData<OneTask[]>(oneKeys.tasks, (current) =>
        current ? update(current) : current,
      ),
    setConnections: (update: (data: OneConnectionsData) => OneConnectionsData) =>
      queryClient.setQueryData<OneConnectionsData>(oneKeys.connections, (current) =>
        current ? update(current) : current,
      ),
    setComputer: (computer: OneComputer) =>
      queryClient.setQueryData<OneComputerData>(oneKeys.computer(true), (current) =>
        current ? { ...current, computer } : { computer },
      ),
    invalidate: (queryKey: readonly unknown[] = oneKeys.all) =>
      queryClient.invalidateQueries({ queryKey }),
  };
}

/** Translated text for a One API error (any thrown value). */
export function useOneErrorText() {
  const t = useExtracted();
  const byCode = (code: OneErrorCode, detail: string | null = null): string => {
    switch (code) {
      case "unauthorized":
        return t("Sign in to use Deni One.");
      case "guest_account":
        return t("Guest accounts cannot use Deni One. Create an account to continue.");
      case "one_disabled":
        return t("Deni One is turned off on this server.");
      case "one_unconfigured":
        return t("Deni One is not set up on this server yet.");
      case "llm_unconfigured":
        return t("No AI model is configured for Deni One on this server yet.");
      case "usage_limit":
        return t("This month's usage is used up. Upgrade your plan to keep going.");
      case "rate_limited":
        return t("Too many requests. Please wait a moment.");
      case "busy":
        return t("One is still working. Wait for it to finish or stop it first.");
      case "not_found":
        return t("This no longer exists. Reload the page and try again.");
      case "invalid_request":
        return detail ?? t("That request was not valid. Check what you entered.");
      case "invalid_schedule":
        return detail
          ? t("Invalid schedule: {message}", { message: detail })
          : t("Invalid schedule. Check the name, the instructions and the time.");
      case "invalid_timezone":
        return t("Unknown time zone.");
      case "invalid_connection":
        return detail ?? t("Enter a name and an https:// address for the app.");
      case "connection_failed":
        return detail
          ? t("The app could not be reached: {message}", { message: detail })
          : t("The app could not be reached.");
      case "computer_unavailable":
        return t("The computer is not available right now.");
      case "file_unavailable":
        return t("This file cannot be opened.");
      case "method_not_allowed":
        return t("This action is not supported.");
      case "internal_error":
        return t("Something went wrong. Please try again.");
    }
  };
  const text = (error: unknown): string =>
    error instanceof OneApiError
      ? byCode(error.code, error.detail)
      : t("Something went wrong. Please try again.");
  return Object.assign(text, { byCode });
}
