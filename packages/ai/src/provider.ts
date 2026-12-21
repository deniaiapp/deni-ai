import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import type { LanguageModel, streamText } from "ai";
import {
  createDeniAnthropic,
  createDeniApi,
  getAnthropicModelId,
  toAnthropicEffort,
} from "./deni-api";
import type { ModelDefinition, ReasoningEffort } from "./models";

/**
 * How a catalog model is called, shared by Deni AI chat and Deni Run: every model goes
 * through the Deni AI API in its author's own API format (OpenAI models on Chat Completions,
 * Anthropic models on Messages), with its reasoning effort and the request options of its
 * author. The key is passed in by the caller; plan access and usage
 * checks stay with the caller too.
 */

const openaiEffortOptions = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type CatalogProviderOptions = NonNullable<
  Parameters<typeof streamText>[0]["providerOptions"]
>;

/** Anthropic request options (`providerOptions.anthropic`). */
export type CatalogAnthropicOptions = AnthropicLanguageModelOptions;

/**
 * Adaptive thinking. Anthropic binds a thinking block to the system prompt, tools and
 * messages it was written with, and Claude Opus 5.6, Sonnet 5.6 and Fable 5.2 refuse the
 * request (400) when one comes back after any of them changed: a turn continued after
 * midnight, a new memory or another tool set. `drop_block` has Anthropic drop such a block
 * and answer. The AI SDK adds the beta header it needs.
 */
const ADAPTIVE_THINKING = {
  type: "adaptive",
  blockBinding: { prefixMismatchBehavior: "drop_block" },
} as const satisfies NonNullable<CatalogAnthropicOptions["thinking"]>;

export type CatalogProviderKeys = {
  deniApiKey?: string | null;
  deniApiBaseUrl?: string | null;
};

/** The Deni AI API key is missing. */
export class CatalogProviderUnavailableError extends Error {
  readonly code = "provider_unavailable";
  constructor() {
    super("Deni AI API is not configured in the current environment.");
    this.name = "CatalogProviderUnavailableError";
  }
}

export function isCatalogProviderUnavailableError(
  error: unknown,
): error is CatalogProviderUnavailableError {
  return (error as { code?: unknown } | null)?.code === "provider_unavailable";
}

export function getCatalogModelProviderId(model: ModelDefinition): string {
  return model.provider ?? model.author;
}

/** The model's id on the Deni AI API: author-prefixed (e.g. `openai/gpt-6.2-sol`). */
export function getDeniApiModelId(model: ModelDefinition): string {
  return model.value.includes("/") ? model.value : `${model.author}/${model.value}`;
}

export type CatalogLanguageModel = {
  model: LanguageModel;
  providerOptions: CatalogProviderOptions;
};

export function createCatalogLanguageModel({
  model: selectedModel,
  reasoningEffort,
  keys,
  anthropicOptions,
  headers,
}: {
  model: ModelDefinition;
  /** Already resolved against the model's `efforts` (and any caller cap). */
  reasoningEffort?: ReasoningEffort;
  keys: CatalogProviderKeys;
  /** More Anthropic request options (merged over the defaults here). */
  anthropicOptions?: CatalogAnthropicOptions;
  headers?: Record<string, string>;
}): CatalogLanguageModel {
  const apiKey = keys.deniApiKey?.trim();
  if (!apiKey) throw new CatalogProviderUnavailableError();
  const settings = { apiKey, baseURL: keys.deniApiBaseUrl, headers };

  if (selectedModel.author === "anthropic") {
    const effort = toAnthropicEffort(reasoningEffort);
    const options: CatalogAnthropicOptions = {
      // Automatic prompt caching: the breakpoint follows the growing conversation.
      cacheControl: { type: "ephemeral" },
      ...(effort ? { effort, thinking: ADAPTIVE_THINKING } : {}),
      ...anthropicOptions,
    };
    return {
      model: createDeniAnthropic(settings).messages(getAnthropicModelId(selectedModel.value)),
      providerOptions: { anthropic: options } as CatalogProviderOptions,
    };
  }

  const openaiReasoningEffort =
    reasoningEffort && (openaiEffortOptions as readonly string[]).includes(reasoningEffort)
      ? reasoningEffort
      : undefined;
  // Chat Completions has no reasoning summary option (the AI SDK warns on every request if
  // it is set).
  return {
    model: createDeniApi(settings).chat(getDeniApiModelId(selectedModel)),
    providerOptions: (openaiReasoningEffort
      ? { openai: { reasoningEffort: openaiReasoningEffort } }
      : {}) as CatalogProviderOptions,
  };
}
