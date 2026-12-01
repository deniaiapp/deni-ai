import type { AssistantModelMessage, ModelMessage } from "ai";

type AssistantContentPart = Exclude<AssistantModelMessage["content"], string>[number];

/**
 * Drop the signed reasoning of earlier turns. Anthropic binds a thinking
 * block's signature to the system prompt and messages it was created with, and
 * rejects it once either changes (a new date or memory in the system prompt,
 * edited project instructions, a model switch, an edited or regenerated
 * branch). Earlier turns' reasoning does not affect the answer, so only the
 * turn being answered (after the last user message, such as a tool loop a
 * questionnaire answer continues) keeps it.
 */
export function stripEarlierTurnReasoning(messages: ModelMessage[]): ModelMessage[] {
  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  return messages.flatMap<ModelMessage>((message, index) => {
    if (index >= lastUserIndex || message.role !== "assistant") return [message];
    if (typeof message.content === "string") return [message];
    const content = message.content.filter<AssistantContentPart>(
      (part) => part.type !== "reasoning",
    );
    // A turn that only reasoned (stopped before answering) has nothing left to send.
    if (content.length === 0) return [];
    return [content.length === message.content.length ? message : { ...message, content }];
  });
}
