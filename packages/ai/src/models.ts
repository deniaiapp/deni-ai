import { getUsageTierMultiplier, USAGE_TIER_MULTIPLIERS, type UsageTier } from "@deniai/billing";

export type Author = "openai" | "anthropic" | "google" | "xai" | "deepseek";

export const reasoningEffortValues = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type ReasoningEffort = (typeof reasoningEffortValues)[number];
export type ModelEfforts = readonly ReasoningEffort[] | false;

export function isReasoningEffort(value: string): value is ReasoningEffort {
  return (reasoningEffortValues as readonly string[]).includes(value);
}

export function getPreferredReasoningEffort(efforts: ModelEfforts): ReasoningEffort {
  if (efforts === false) {
    return "high";
  }

  const preferredOrder: readonly ReasoningEffort[] = [
    "high",
    "medium",
    "low",
    "minimal",
    "none",
    "xhigh",
    "max",
  ];

  for (const effort of preferredOrder) {
    if (efforts.includes(effort)) {
      return effort;
    }
  }

  return efforts[0] ?? "high";
}

export function resolveReasoningEffort(
  efforts: ModelEfforts,
  requestedEffort: string | null | undefined,
): ReasoningEffort | undefined {
  if (efforts === false) {
    return undefined;
  }

  if (requestedEffort && isReasoningEffort(requestedEffort) && efforts.includes(requestedEffort)) {
    return requestedEffort;
  }

  return getPreferredReasoningEffort(efforts);
}

export type Models = {
  [key: string]: {
    author: Author;
    model: string;
    label: string;
    provider: string;
  };
};

export type ModelDeprecation = {
  date: string;
  kind: "retirement" | "shutdown";
  tentative?: boolean;
};

/**
 * Usage tiers and the quota multiplier of each, from `@deniai/billing`.
 */
export { getUsageTierMultiplier, USAGE_TIER_MULTIPLIERS, type UsageTier };

export type ModelDefinition = {
  name: string;
  value: string;
  author: Author;
  description?: string;
  featured?: boolean;
  /**
   * When true, the model is limited to the Plus / Pro / Team tiers.
   * Go and card verification on the Free plan do not unlock it.
   */
  paidOnly?: boolean;
  /**
   * When true, the model is limited to the Pro tier (including team plans).
   * Plus, Go, and Free accounts cannot use it.
   */
  proOnly?: boolean;
  default?: boolean;
  provider?: string;
  efforts: ModelEfforts;
  contextWindow?: number;
  /**
   * Usage tier (see {@link USAGE_TIER_MULTIPLIERS}): each token counts as the
   * tier's multiplier toward the user's monthly quota. `undefined` means
   * Tier 1 (1×).
   * Shown to users as "Tier N" in the UI.
   */
  usageTier?: UsageTier;
  /**
   * When true, the model supports OpenAI Pro reasoning mode
   * (`reasoning.mode: "pro"`), available on GPT-6. Enabling Pro
   * multiplies usage by {@link OPENAI_PRO_MODE_MULTIPLIER} on top of the base
   * token multiplier.
   */
  supportsProMode?: boolean;
  /**
   * When true, the model supports OpenAI Fast mode (`service_tier: "fast"`,
   * formerly Priority Processing). Enabling Fast multiplies usage by
   * {@link OPENAI_FAST_MODE_MULTIPLIER} on top of the base token multiplier.
   */
  supportsFastMode?: boolean;
  /**
   * Provider lifecycle details from an upcoming deprecation or retirement notice.
   * The date is stored as an ISO calendar date (`YYYY-MM-DD`). A tentative date
   * is the provider's earliest stated retirement date, not a confirmed shutdown.
   */
  deprecation?: ModelDeprecation;
};

export function formatModelDeprecationDate(date: string, locale: string): string {
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsedDate.getTime())) {
    return date;
  }

  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(parsedDate);
}

// Usage tiers follow API cost (see USAGE_TIER_MULTIPLIERS): a model breaks even at a
// multiplier of twice its standard input price per 1M tokens, and takes the tier at or
// just under that value: up to $0.50 = Tier 1 (1x), $1 = Tier 2 (2x), $2 = Tier 3 (4x),
// $4 = Tier 4 (8x), $8 = Tier 5 (16x). Chat and Flixa use the same tier for a model.
// The current model of each line is offered, and the previous one where a note below says so.
// Rates checked 2026-11-25 against:
// https://developers.openai.com/api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
// https://console.groq.com/docs/models
// https://api-docs.deepseek.com/quick_start/pricing (checked 2026-12-01)
// Pro/Fast mode and long-context multipliers are applied separately.
const catalogModels: readonly ModelDefinition[] = [
  // Claude Opus 5.6 and Claude Sonnet 5.6 standard rates verified 2026-12-21: what the 5.5
  // models cost, Opus $4 / $20 (Tier 4) and Sonnet $2 / $10 (Tier 3) per 1M input / output
  // tokens; 1M context. Thinking is always on and its effort is low to max. The 5.5 models
  // stay next to them.
  // https://platform.claude.com/docs/en/about-claude/pricing
  // https://platform.claude.com/docs/en/about-claude/models/overview
  {
    name: "Claude Opus 5.6",
    value: "claude-opus-5.6",
    usageTier: 4,
    author: "anthropic",
    description: "Anthropic's flagship for agentic coding, computer use, and knowledge work.",
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_000_000,
  },
  {
    name: "Claude Opus 5.5",
    value: "claude-opus-5.5",
    usageTier: 4,
    author: "anthropic",
    description:
      "Previous Anthropic flagship for agentic coding, computer use, and knowledge work.",
    featured: true,
    efforts: ["low", "medium", "high", "max"],
    contextWindow: 1_000_000,
  },
  {
    name: "Claude Fable 5.2",
    value: "claude-fable-5.2",
    usageTier: 5,
    author: "anthropic",
    description:
      "Anthropic's most capable model for demanding reasoning and long-horizon agentic work.",
    paidOnly: true,
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_000_000,
  },
  {
    name: "Claude Sonnet 5.6",
    value: "claude-sonnet-5.6",
    usageTier: 3,
    author: "anthropic",
    description: "Fast, balanced model for coding, agents, and everyday knowledge work.",
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_000_000,
  },
  {
    name: "Claude Sonnet 5.5",
    value: "claude-sonnet-5.5",
    usageTier: 3,
    author: "anthropic",
    description: "Previous fast, balanced model for coding, agents, and everyday knowledge work.",
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_000_000,
  },
  {
    name: "Claude Haiku 5.5",
    value: "claude-haiku-5.5",
    usageTier: 1,
    author: "anthropic",
    description: "Fast, lightweight Claude 5 model for everyday chat and quick reasoning.",
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_000_000,
  },
  // GPT-6.3 Astra, GPT-6.2 Astra / Sol and GPT-6.1 Terra standard rates (GPT-6.3 Astra
  // verified 2026-12-12, the others 2026-11-25): both Astra models $8 / $40, Sol $2 / $10,
  // Terra $1 / $5 per 1M input / output tokens; 1.05M context. The Astra models and Sol
  // reject `reasoning.effort: "none"`; none of the four lists a Pro reasoning mode, all
  // have Fast mode. The Astra models are Tier 5, Sol Tier 3, Terra Tier 2. GPT-6.2 Astra
  // stays next to GPT-6.3 Astra. The Deni AI API serves all of them through the Lolipop
  // gateway.
  // https://developers.openai.com/api/docs/pricing
  // https://developers.openai.com/api/docs/models
  // https://developers.openai.com/api/docs/models/gpt-6.3-astra
  {
    name: "GPT-6.3 Astra",
    value: "gpt-6.3-astra",
    supportsFastMode: true,
    usageTier: 5,
    author: "openai",
    description: "OpenAI flagship for complex reasoning, coding, and agentic work.",
    paidOnly: true,
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_050_000,
  },
  {
    name: "GPT-6.2 Astra",
    value: "gpt-6.2-astra",
    supportsFastMode: true,
    usageTier: 5,
    author: "openai",
    description: "Previous OpenAI flagship for complex reasoning, coding, and agentic work.",
    paidOnly: true,
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    contextWindow: 1_050_000,
  },
  {
    name: "GPT-6.2 Sol",
    value: "gpt-6.2-sol",
    usageTier: 3,
    author: "openai",
    description: "High-end GPT-6.2 model for demanding reasoning, coding, and agentic work.",
    featured: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    supportsFastMode: true,
    contextWindow: 1_050_000,
  },
  {
    name: "GPT-6.1 Terra",
    value: "gpt-6.1-terra",
    usageTier: 2,
    author: "openai",
    description: "Balanced GPT-6.1 model for everyday coding, agents, and knowledge work.",
    featured: true,
    efforts: ["none", "low", "medium", "high", "xhigh", "max"],
    supportsFastMode: true,
    contextWindow: 1_050_000,
  },
  {
    name: "GPT-6 Luna",
    value: "gpt-6-luna",
    usageTier: 1,
    author: "openai",
    description: "Fast, cost-efficient GPT-6 model for high-volume tasks.",
    featured: true,
    efforts: ["none", "low", "medium", "high", "xhigh", "max"],
    supportsProMode: true,
    supportsFastMode: true,
    contextWindow: 1_050_000,
  },
  // DeepSeek V4.1 Flash standard (peak) rates verified 2026-12-01: $0.30 / $1.20 per 1M
  // input / output tokens (half of that off-peak), 1M context. Tier 2 (2x), above what the
  // price alone gives: Tier 1 was a campaign rate (until 2026-12-11). Thinking is on by
  // default and its effort is low, high or max (the API maps the other values onto these).
  // The Deni AI API serves it through the Lolipop gateway.
  // https://api-docs.deepseek.com/quick_start/pricing
  // https://api-docs.deepseek.com/guides/thinking_mode
  {
    name: "DeepSeek V4.1 Flash",
    value: "deepseek-v4.1-flash",
    usageTier: 2,
    author: "deepseek",
    description: "Fast, low-cost DeepSeek model for everyday chat, coding, and reasoning.",
    efforts: ["low", "high", "max"],
    contextWindow: 1_000_000,
  },
  // {
  //   name: "Grok 4.5",
  //   value: "grok-4.5",
  //   author: "xai",
  //   description: "xAI's smartest model for coding, knowledge work, and STEM.",
  //   featured: true,
  //   efforts: ["low", "high"],
  //   contextWindow: 500_000,
  // },
  // {
  //   name: "Grok 4.3",
  //   value: "grok-4.3",
  //   author: "xai",
  //   description: "Strong all-around Grok model for reasoning, coding, and everyday agentic work.",
  //   efforts: ["low", "high"],
  //   contextWindow: 1_000_000,
  // },
  // {
  //   name: "Grok 4.20",
  //   value: "grok-4.20",
  //   author: "xai",
  //   description: "Long-context Grok model for research, tool use, and multi-step tasks.",
  //   efforts: ["low", "high"],
  //   contextWindow: 2_000_000,
  // },
  // {
  //   name: "Grok 4.20 Multi Agent",
  //   value: "grok-4.20-multi-agent",
  //   author: "xai",
  //   description: "Multi-agent Grok 4.20 for deep research with coordinated tool use.",
  //   efforts: false,
  //   contextWindow: 2_000_000,
  // },
  // {
  //   name: "Grok Build",
  //   value: "grok-build-0.1",
  //   author: "xai",
  //   description: "Fast coding model for agentic software engineering and Grok Build workflows.",
  //   efforts: false,
  //   contextWindow: 256_000,
  // },
];

/**
 * Routes every model through the Deni AI API, which does not offer Pro and Fast
 * modes (`*-pro` models, `service_tier`).
 */
function withDeniRouting(model: ModelDefinition): ModelDefinition {
  const { supportsProMode: _pro, supportsFastMode: _fast, ...rest } = model;
  return { ...rest, provider: "deni" };
}

export const models: readonly ModelDefinition[] = catalogModels.map(withDeniRouting);

export const defaultModel = models.find((model) => model.value === "claude-haiku-5.5") ?? models[0];

/**
 * Models available on the Free plan.
 * Verified cards and Go unlock the catalog except `paidOnly` and `proOnly`
 * models; Plus unlocks everything except `proOnly` models, and Pro / Team unlock
 * everything.
 */
export const FREE_PLAN_MODEL_VALUES = [
  "gpt-6-luna",
  "gpt-6.1-terra",
  "claude-haiku-5.5",
  "deepseek-v4.1-flash",
] as const;

const freePlanModelSet = new Set<string>(FREE_PLAN_MODEL_VALUES);

/** Guest sessions are intentionally limited to the default model, Claude Haiku 5.5. */
export const GUEST_MODEL_VALUES = ["claude-haiku-5.5"] as const;

const guestModelSet = new Set<string>(GUEST_MODEL_VALUES);

export function isFreePlanModel(modelValue: string): boolean {
  return freePlanModelSet.has(modelValue);
}

export function isPaidOnlyModel(modelValue: string): boolean {
  return models.some((model) => model.value === modelValue && model.paidOnly);
}

export function isProOnlyModel(modelValue: string): boolean {
  return models.some((model) => model.value === modelValue && model.proOnly);
}

export function isGuestModel(modelValue: string): boolean {
  return guestModelSet.has(modelValue);
}

export function getModelsForGuest() {
  return models.filter((model) => isGuestModel(model.value));
}

export function isModelAllowedForAccount(
  modelValue: string,
  tier: "free" | "go" | "plus" | "pro" | null | undefined,
  hasVerifiedPaymentMethod = false,
): boolean {
  if (isProOnlyModel(modelValue)) {
    return tier === "pro";
  }

  if (tier === "plus" || tier === "pro") {
    return true;
  }

  if (isPaidOnlyModel(modelValue)) {
    return false;
  }

  // Go matches a Free account with a verified card.
  return tier === "go" || hasVerifiedPaymentMethod || isFreePlanModel(modelValue);
}

/** Pro mode is limited to Plus and Pro; Go and card verification on Free do not unlock it. */
export function isProModeAllowedForAccount(
  tier: "free" | "go" | "plus" | "pro" | null | undefined,
): boolean {
  return tier === "plus" || tier === "pro";
}

export function getModelsForPlanTier(
  tier: "free" | "go" | "plus" | "pro" | null | undefined,
  hasVerifiedPaymentMethod = false,
) {
  return models.filter((model) =>
    isModelAllowedForAccount(model.value, tier, hasVerifiedPaymentMethod),
  );
}

export function getModelDefinition(modelId: string) {
  return models.find((model) => model.value === modelId);
}

export function getModelContextWindow(modelId: string) {
  return getModelDefinition(modelId)?.contextWindow;
}

export function getModelTokenMultiplier(modelId: string): number {
  return getUsageTierMultiplier(getModelDefinition(modelId)?.usageTier);
}

/**
 * OpenAI 1M-class models bill each request at a premium when its prompt
 * exceeds this input-token threshold: 2× usage for that request once input
 * > 200K tokens. Tool-step prompts are separate requests.
 */
export const OPENAI_LONG_CONTEXT_INPUT_THRESHOLD = 200_000;
export const OPENAI_LONG_CONTEXT_MULTIPLIER = 2;
const OPENAI_LONG_CONTEXT_MIN_WINDOW = 1_000_000;

/**
 * GPT-6 Pro reasoning modes multiply billed usage by this factor
 * on top of the model's base token multiplier (product policy: base × 3).
 */
export const OPENAI_PRO_MODE_MULTIPLIER = 3;

/**
 * OpenAI Fast mode (`service_tier: "fast"`) multiplies billed usage by this
 * factor on top of the model's base token multiplier (API Fast pricing: 2×).
 */
export const OPENAI_FAST_MODE_MULTIPLIER = 2;

export function supportsOpenAILongContextPricing(modelId: string): boolean {
  const model = getModelDefinition(modelId);
  if (!model || model.author !== "openai") {
    return false;
  }
  return (model.contextWindow ?? 0) >= OPENAI_LONG_CONTEXT_MIN_WINDOW;
}

export function supportsModelProMode(modelId: string): boolean {
  return Boolean(getModelDefinition(modelId)?.supportsProMode);
}

export function supportsModelFastMode(modelId: string): boolean {
  return Boolean(getModelDefinition(modelId)?.supportsFastMode);
}

/**
 * Returns 2 when an OpenAI 1M-context model request exceeds the long-context
 * input threshold; otherwise 1.
 */
export function getOpenAILongContextMultiplier(modelId: string, inputTokens: number): number {
  if (!supportsOpenAILongContextPricing(modelId)) {
    return 1;
  }
  if (!Number.isFinite(inputTokens) || inputTokens <= OPENAI_LONG_CONTEXT_INPUT_THRESHOLD) {
    return 1;
  }
  return OPENAI_LONG_CONTEXT_MULTIPLIER;
}

export type EffectiveTokenMultiplierOptions = {
  proMode?: boolean;
  fastMode?: boolean;
  /** When the usage happens; picks the usage promotions in effect. Defaults to now. */
  now?: Date;
};

export type UsagePromotion = {
  id: string;
  models: readonly string[];
  /** Weight of the models' tokens while it runs: 0.5 counts them at half. */
  factor: number;
  /** First moment the promotion no longer applies. */
  endsAt: Date;
};

/** End of the v8 launch promotions: the last day they apply is 2026-12-01 (JST). */
const V8_LAUNCH_ENDS_AT = new Date("2026-12-02T00:00:00+09:00");

/**
 * Limited-time usage discounts on top of a model's tier. v8 launch, through
 * 2026-12-01 (JST): Claude Opus 5.5 counts half (50% off) and Claude Fable 5.2
 * three quarters (25% off) toward the monthly usage. Flixa applies the same list.
 */
export const USAGE_PROMOTIONS: readonly UsagePromotion[] = [
  {
    id: "v8-launch-claude-opus",
    models: ["claude-opus-5.5"],
    factor: 0.5,
    endsAt: V8_LAUNCH_ENDS_AT,
  },
  {
    id: "v8-launch-claude-fable",
    models: ["claude-fable-5.2"],
    factor: 0.75,
    endsAt: V8_LAUNCH_ENDS_AT,
  },
];

/** The usage promotion running for a model at `now`, if any. */
export function getUsagePromotion(modelId: string, now: Date = new Date()): UsagePromotion | null {
  return (
    USAGE_PROMOTIONS.find(
      (promotion) => promotion.models.includes(modelId) && now < promotion.endsAt,
    ) ?? null
  );
}

/**
 * Combines the static model token multiplier with optional Pro-mode 3×,
 * Fast-mode 2×, a running usage promotion (`USAGE_PROMOTIONS`), and OpenAI
 * long-context 2× pricing when `inputTokens` is provided and exceeds the threshold.
 */
export function getEffectiveTokenMultiplier(
  modelId: string,
  inputTokens?: number,
  options?: EffectiveTokenMultiplierOptions,
): number {
  const base = getModelTokenMultiplier(modelId);
  const proMultiplier =
    options?.proMode && supportsModelProMode(modelId) ? OPENAI_PRO_MODE_MULTIPLIER : 1;
  const fastMultiplier =
    options?.fastMode && supportsModelFastMode(modelId) ? OPENAI_FAST_MODE_MULTIPLIER : 1;
  const promotionFactor = getUsagePromotion(modelId, options?.now)?.factor ?? 1;
  const withModes = base * proMultiplier * fastMultiplier * promotionFactor;
  if (typeof inputTokens !== "number") {
    return withModes;
  }
  return withModes * getOpenAILongContextMultiplier(modelId, inputTokens);
}
