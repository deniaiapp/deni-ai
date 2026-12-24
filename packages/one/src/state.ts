import { loadAgent, patchAgent } from "./agent-store";
import { computerView } from "./computer";
import type { OneState } from "./contract";
import { isValidTimezone } from "./cron";
import { OneError } from "./errors";
import { listMemories } from "./memories";
import { effectiveMode } from "./model";
import { parseOneMode } from "./mode";
import { oneCapabilities } from "./runtime";
import { listSchedules } from "./schedules";
import { listTasks } from "./tasks";

const MAX_INSTRUCTIONS_LENGTH = 4_000;

/** Everything the One screen shows besides the conversation. Creates the agent on first use. */
export async function getState(userId: string): Promise<OneState> {
  const agent = await loadAgent(userId);
  const [mode, memories, schedules, tasks, computer] = await Promise.all([
    effectiveMode(userId, agent.mode),
    listMemories(userId),
    listSchedules(userId),
    listTasks(userId),
    computerView(userId),
  ]);
  return {
    capabilities: oneCapabilities(),
    timezone: agent.timezone,
    mode,
    instructions: agent.instructions,
    unread: agent.unread,
    memories,
    schedules,
    tasks,
    computer,
  };
}

export async function updateSettings(
  userId: string,
  patch: { timezone?: string; mode?: string; instructions?: string },
): Promise<OneState> {
  await loadAgent(userId);
  const next: Parameters<typeof patchAgent>[1] = {};
  if (patch.timezone !== undefined) {
    if (typeof patch.timezone !== "string" || !isValidTimezone(patch.timezone)) {
      throw new OneError(
        "invalid_timezone",
        "Unknown time zone. Use an IANA name such as Asia/Tokyo or America/New_York.",
      );
    }
    // Existing schedules keep the zone they were made in; this is the default for new ones.
    next.timezone = patch.timezone;
  }
  if (patch.mode !== undefined) next.mode = parseOneMode(patch.mode);
  if (patch.instructions !== undefined) {
    if (typeof patch.instructions !== "string") {
      throw new OneError("invalid_request", "Instructions must be text.");
    }
    const instructions = patch.instructions.trim();
    if (instructions.length > MAX_INSTRUCTIONS_LENGTH) {
      throw new OneError(
        "invalid_request",
        `Instructions can be at most ${MAX_INSTRUCTIONS_LENGTH} characters.`,
      );
    }
    next.instructions = instructions;
  }
  if (Object.keys(next).length > 0) await patchAgent(userId, next);
  return getState(userId);
}
