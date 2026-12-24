import { createDeniUtilityModel, DENI_API_UTILITY_MODEL_ID } from "@deniai/ai/deni-api";
import { getModelDefinition } from "@deniai/ai/models";
import {
  createCatalogLanguageModel,
  isCatalogProviderUnavailableError,
  type CatalogAnthropicOptions,
  type CatalogProviderOptions,
} from "@deniai/ai/provider";
import type { LanguageModel } from "ai";

import { OneError } from "./errors";
import { oneModeForAccount, parseOneMode, splitOneMode, type OneMode } from "./mode";
import { oneConfig, oneDeps } from "./runtime";
import { getAccess } from "./usage";

function llmUnconfigured() {
  return new OneError("llm_unconfigured", "Deni One is not connected to a language model yet.");
}

/**
 * The mode a turn of this account really runs on: the saved one when the plan allows its
 * model (the chat rules), else a model it does allow.
 */
export async function effectiveMode(userId: string, saved: string | null): Promise<OneMode> {
  const mode = parseOneMode(saved);
  if (oneDeps().languageModel) return mode;
  // Without the plan the saved model stays: the usage check of the turn reports the failure.
  const access = await getAccess(userId).catch(() => null);
  return access ? oneModeForAccount(mode, access) : mode;
}

/** One's own request options for Anthropic models, tuned for long tool loops. */
const ANTHROPIC_OPTIONS: CatalogAnthropicOptions = {
  // A signed thinking block whose earlier conversation changed (a compacted history) is
  // dropped by Anthropic instead of failing the whole request.
  thinking: { type: "adaptive", blockBinding: { prefixMismatchBehavior: "drop_block" } },
};

export type ResolvedModel = {
  model: LanguageModel;
  /** The catalog id usage is charged for. */
  modelId: string;
  mode: OneMode;
  providerOptions: CatalogProviderOptions | undefined;
};

/** The language model of a turn: a chat catalog model, called through the Deni AI API. */
export async function resolveModel(userId: string, saved: string | null): Promise<ResolvedModel> {
  const mode = await effectiveMode(userId, saved);
  const { model: modelId, reasoningEffort } = splitOneMode(mode);
  const override = oneDeps().languageModel;
  if (override) return { model: override(modelId), modelId, mode, providerOptions: undefined };
  const definition = getModelDefinition(modelId);
  if (!definition) throw llmUnconfigured();
  const config = oneConfig();
  try {
    const resolved = createCatalogLanguageModel({
      model: definition,
      reasoningEffort,
      keys: { deniApiKey: config.deniApiKey, deniApiBaseUrl: config.deniApiBaseUrl },
      anthropicOptions: ANTHROPIC_OPTIONS,
    });
    return { model: resolved.model, modelId, mode, providerOptions: resolved.providerOptions };
  } catch (error) {
    if (isCatalogProviderUnavailableError(error)) throw llmUnconfigured();
    throw error;
  }
}

/** A small, cheap model for housekeeping (summarizing old history). */
export function utilityModel(): { model: LanguageModel; modelId: string } {
  const override = oneDeps().languageModel;
  if (override) {
    return { model: override(DENI_API_UTILITY_MODEL_ID), modelId: DENI_API_UTILITY_MODEL_ID };
  }
  const { deniApiKey, deniApiBaseUrl } = oneConfig();
  if (!deniApiKey) throw llmUnconfigured();
  return {
    // Housekeeping needs little thinking, which counts against maxOutputTokens.
    model: createDeniUtilityModel(
      { apiKey: deniApiKey, baseURL: deniApiBaseUrl },
      { effort: "low" },
    ),
    modelId: DENI_API_UTILITY_MODEL_ID,
  };
}
