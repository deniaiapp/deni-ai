import {
  defaultModel,
  getModelDefinition,
  getPreferredReasoningEffort,
  isModelAllowedForAccount,
  models,
  resolveReasoningEffort,
  type ModelDefinition,
  type ReasoningEffort,
} from "@deniai/ai/models";

/**
 * Deni One calls the chat catalog's models (`@deniai/ai/models`), with chat's plan access
 * rules. The account's choice is one string, `<model>@<effort>` (`one_agents.mode`, the
 * API's `mode`), e.g. `claude-sonnet-5.5@high`. Pure and safe in the browser.
 */
export type OneMode = string;

const SEPARATOR = "@";

export function joinOneMode(model: string, reasoningEffort?: ReasoningEffort | null): OneMode {
  const definition = getModelDefinition(model);
  const effort = definition
    ? resolveReasoningEffort(definition.efforts, reasoningEffort)
    : (reasoningEffort ?? undefined);
  return effort ? `${model}${SEPARATOR}${effort}` : model;
}

/** A new account starts on the chat default model. */
export const DEFAULT_ONE_MODE: OneMode = joinOneMode(
  defaultModel.value,
  getPreferredReasoningEffort(defaultModel.efforts),
);

/** A valid mode for any stored or client-sent value; unknown values give the default. */
export function parseOneMode(value: unknown): OneMode {
  if (typeof value !== "string" || !value) return DEFAULT_ONE_MODE;
  const at = value.lastIndexOf(SEPARATOR);
  const model = at === -1 ? value : value.slice(0, at);
  if (!getModelDefinition(model)) return DEFAULT_ONE_MODE;
  return joinOneMode(model, (at === -1 ? undefined : value.slice(at + 1)) as ReasoningEffort);
}

export function splitOneMode(mode: OneMode): {
  model: string;
  /** Undefined for a model without reasoning efforts. */
  reasoningEffort: ReasoningEffort | undefined;
} {
  const parsed = parseOneMode(mode);
  const at = parsed.lastIndexOf(SEPARATOR);
  return at === -1
    ? { model: parsed, reasoningEffort: undefined }
    : { model: parsed.slice(0, at), reasoningEffort: parsed.slice(at + 1) as ReasoningEffort };
}

export type OneModelAccess = {
  tier: "free" | "go" | "plus" | "pro" | null | undefined;
  hasVerifiedPaymentMethod?: boolean;
};

function usable(model: ModelDefinition, access: OneModelAccess) {
  return isModelAllowedForAccount(model.value, access.tier, access.hasVerifiedPaymentMethod);
}

/**
 * The mode a turn really runs on: the saved one when the plan allows its model, else the
 * default, else the first catalog model the plan allows. A saved model can stop being
 * allowed after a downgrade; scheduled work then keeps running on another one.
 */
export function oneModeForAccount(mode: OneMode, access: OneModelAccess): OneMode {
  const { model, reasoningEffort } = splitOneMode(mode);
  const saved = getModelDefinition(model);
  if (saved && usable(saved, access)) return parseOneMode(mode);
  const fallback = [defaultModel, ...models].find((item) => usable(item, access));
  if (!fallback) return parseOneMode(mode);
  return joinOneMode(
    fallback.value,
    resolveReasoningEffort(fallback.efforts, reasoningEffort) ??
      getPreferredReasoningEffort(fallback.efforts),
  );
}
