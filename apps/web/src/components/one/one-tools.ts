import { ONE_TOOLS, type OneMessage, type OneToolName } from "@deniai/one/contract";

/**
 * How a tool call of One reads in the conversation: which tool it is, where it stands and
 * the one detail worth showing (the command, the file, the search). Pure.
 */

export type OneToolPart = {
  type: string;
  toolName?: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  errorText?: string;
  approval?: { id: string; approved?: boolean; reason?: string; isAutomatic?: boolean };
};

export function isOneToolPart(part: { type: string }): part is OneToolPart {
  return part.type.startsWith("tool-") || part.type === "dynamic-tool";
}

/** The tool's name as the model called it (`tool-<name>` or a dynamic tool's `toolName`). */
export function rawToolName(part: OneToolPart) {
  return part.type === "dynamic-tool" ? (part.toolName ?? "") : part.type.slice("tool-".length);
}

/** The contract's tool, or null for a tool this client does not know yet. */
export function oneToolName(part: OneToolPart): OneToolName | null {
  const name = rawToolName(part);
  return (ONE_TOOLS as readonly string[]).includes(name) ? (name as OneToolName) : null;
}

export type OneToolPhase =
  /** Being written or executed right now. */
  | "running"
  /** Waiting for the person's Approve / Deny. */
  | "approval"
  | "done"
  | "failed"
  /** The person said no. */
  | "denied"
  /** The turn ended before the tool did (stopped, or the page was closed). */
  | "stopped";

/** `live`: the part belongs to the turn that is streaming now. */
export function oneToolPhase(part: OneToolPart, live: boolean): OneToolPhase {
  switch (part.state) {
    case "output-available":
      return "done";
    case "output-error":
      return "failed";
    case "output-denied":
      return "denied";
    case "approval-requested":
      return "approval";
    case "approval-responded":
      if (part.approval?.approved === false) return "denied";
      return live ? "running" : "stopped";
    default:
      return live ? "running" : "stopped";
  }
}

/** True when the person, not a rule, has to answer (or answered) this call. */
export function needsPersonApproval(part: OneToolPart) {
  return Boolean(part.approval && !part.approval.isAutomatic);
}

function field(input: unknown, key: string) {
  if (!input || typeof input !== "object") return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function snippet(value: string | undefined, max = 96) {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The detail next to a step's label. `mono` marks commands and paths. */
export function oneToolDetail(
  name: OneToolName | null,
  input: unknown,
): { text: string; mono: boolean } | null {
  const plain = (value: string | undefined) => {
    const text = snippet(value);
    return text ? { text, mono: false } : null;
  };
  const mono = (value: string | undefined) => {
    const text = snippet(value);
    return text ? { text, mono: true } : null;
  };
  switch (name) {
    case "remember":
      return plain(field(input, "text"));
    case "createSchedule":
    case "updateSchedule":
      return plain(field(input, "name"));
    case "webSearch":
      return plain(field(input, "query"));
    case "runCommand":
      return mono(field(input, "command"));
    case "listFiles":
    case "readFile":
    case "writeFile":
      return mono(field(input, "path"));
    case "callApp":
      return plain(field(input, "explanation"));
    default:
      return null;
  }
}

/** The app and the tool of a `callApp` step. */
export function callAppTarget(input: unknown) {
  return { app: field(input, "app") ?? null, tool: field(input, "tool") ?? null };
}

/** The arguments of a `callApp` step as indented JSON, for the approval card. */
export function callAppArguments(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const value = (input as Record<string, unknown>).arguments;
  if (!value || typeof value !== "object" || Object.keys(value).length === 0) return null;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return null;
  }
}

/** True while the newest reply has no text yet, so the typing dots stand in for it. */
export function awaitingReply(messages: OneMessage[]) {
  const last = messages.at(-1);
  if (!last || last.role === "user") return true;
  return !last.parts.some(
    (part) => (part.type === "text" && part.text.trim() !== "") || isOneToolPart(part),
  );
}

/** A message that only marks where the model's context starts again. */
export function isContextReset(message: OneMessage) {
  return message.metadata?.contextReset === true;
}
