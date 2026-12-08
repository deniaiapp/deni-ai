import { createAnthropic, type AnthropicProvider } from "@ai-sdk/anthropic";
import { createOpenAI, type OpenAIProvider } from "@ai-sdk/openai";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel } from "ai";
import type { ReasoningEffort } from "./models";

/**
 * The Deni AI API (`https://api.deniai.app/v1`): the one upstream of every model Deni AI
 * calls. It serves each model in its author's own API format, without translating between
 * them: OpenAI models on the OpenAI-compatible endpoints, Anthropic models on `/v1/messages`.
 */

export const DENI_API_DEFAULT_BASE_URL = "https://api.deniai.app/v1";

/**
 * The model of background work that needs no particular model: chat titles, memory
 * extraction, ad review, Run's summaries. This is its catalog id, which usage is charged for.
 */
export const DENI_API_UTILITY_MODEL_ID = "anthropic/claude-haiku-5.5";

export type DeniApiSettings = {
  apiKey: string;
  baseURL?: string | null;
  headers?: Record<string, string>;
};

/** OpenAI models, on the Deni AI API's OpenAI-compatible endpoints. */
export function createDeniApi({ apiKey, baseURL, headers }: DeniApiSettings): OpenAIProvider {
  return createOpenAI({ apiKey, baseURL: baseURL || DENI_API_DEFAULT_BASE_URL, headers });
}

/** Anthropic models, on the Deni AI API's `/v1/messages` (the key goes as `x-api-key`). */
export function createDeniAnthropic({
  apiKey,
  baseURL,
  headers,
}: DeniApiSettings): AnthropicProvider {
  return createAnthropic({ apiKey, baseURL: baseURL || DENI_API_DEFAULT_BASE_URL, headers });
}

/**
 * What the user reads, in chat and in Deni Run, when a model provider's content filter
 * refused the request.
 */
export const CONTENT_BLOCKED_MESSAGE =
  "The model provider's content filter blocked this request. Change your message or attachments and try again.";

// The Deni AI API's code (`content_blocked`) and message, and the wording of upstreams it
// passes through as an `upstream_error` (`content-blocked (request id: …)`).
const CONTENT_BLOCKED_PATTERN = /content[-_ ]blocked|content[-_ ]filter|content_policy_violation/i;

/**
 * Whether a failed model call was refused by a provider's content filter. Sending the same
 * request again gets the same answer, so the user has to change it.
 *
 * Reads the AI SDK's errors: an `APICallError` built from an HTTP response (`responseBody`,
 * `data.error`) or from a stream's error frame (`data`), and the last error of a `RetryError`.
 */
export function isContentBlockedError(error: unknown, depth = 0): boolean {
  if (typeof error === "string") return CONTENT_BLOCKED_PATTERN.test(error);
  if (!error || typeof error !== "object" || depth > 4) return false;
  const record = error as Record<string, unknown>;
  return [
    record.code,
    record.message,
    record.responseBody,
    record.data,
    record.error,
    record.cause,
    record.lastError,
  ].some((value) => isContentBlockedError(value, depth + 1));
}

/**
 * The id of an Anthropic model as Anthropic names it (`claude-haiku-5-5`), from its catalog
 * id (`anthropic/claude-haiku-5.5` or `claude-haiku-5.5`). The Deni AI API accepts it, and
 * the AI SDK reads the model's limits and options (output tokens, thinking, effort) from it.
 */
export function getAnthropicModelId(catalogId: string): string {
  return catalogId.replace(/^anthropic\//, "").replaceAll(".", "-");
}

const anthropicEfforts = ["low", "medium", "high", "xhigh", "max"] as const;
export type AnthropicEffort = (typeof anthropicEfforts)[number];

export function toAnthropicEffort(
  effort: ReasoningEffort | undefined,
): AnthropicEffort | undefined {
  return effort && (anthropicEfforts as readonly string[]).includes(effort)
    ? (effort as AnthropicEffort)
    : undefined;
}

/**
 * The utility model (`DENI_API_UTILITY_MODEL_ID`) for background work. Claude Haiku 5.5
 * thinks by default, and thinking counts against `maxOutputTokens`: a short limit cuts an
 * answer off mid-sentence, so background work asks for little of it (`effort`).
 */
export function createDeniUtilityModel(
  settings: DeniApiSettings,
  { effort }: { effort?: AnthropicEffort } = {},
): LanguageModel {
  const model = createDeniAnthropic(settings).messages(
    getAnthropicModelId(DENI_API_UTILITY_MODEL_ID),
  );
  if (!effort) return model;
  return wrapLanguageModel({
    model,
    middleware: defaultSettingsMiddleware({
      settings: { providerOptions: { anthropic: { effort } } },
    }),
  });
}
