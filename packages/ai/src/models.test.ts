import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  getEffectiveTokenMultiplier,
  getModelTokenMultiplier,
  getModelsForGuest,
  getUsagePromotion,
  getModelsForPlanTier,
  isFreePlanModel,
  isModelAllowedForAccount,
  isProModeAllowedForAccount,
  models,
} from "./models";

describe("model access", () => {
  const restrictedModel = models.find((model) => !isFreePlanModel(model.value));

  test("unverified free accounts only see the free catalog", () => {
    assert.ok(restrictedModel);
    assert.deepEqual(
      getModelsForPlanTier("free"),
      models.filter((model) => isFreePlanModel(model.value)),
    );
    assert.equal(isModelAllowedForAccount(restrictedModel.value, "free"), false);
  });

  test("verified free accounts can use the catalog except paid-only models", () => {
    const verifiedOnlyModel = models.find(
      (model) => !model.paidOnly && !model.proOnly && !isFreePlanModel(model.value),
    );
    assert.ok(verifiedOnlyModel);
    assert.deepEqual(
      getModelsForPlanTier("free", true),
      models.filter((model) => !model.paidOnly && !model.proOnly),
    );
    assert.equal(isModelAllowedForAccount(verifiedOnlyModel.value, "free", true), true);
  });

  test("Go unlocks the same catalog as a verified free account", () => {
    assert.deepEqual(getModelsForPlanTier("go"), getModelsForPlanTier("free", true));
  });

  test("paid-only models require Plus or higher", () => {
    assert.equal(isModelAllowedForAccount("gpt-6.2-astra", "free", true), false);
    assert.equal(isModelAllowedForAccount("gpt-6.2-astra", "free"), false);
    assert.equal(isModelAllowedForAccount("gpt-6.2-astra", "go"), false);
    assert.equal(isModelAllowedForAccount("gpt-6.2-astra", "plus"), true);
    assert.equal(isModelAllowedForAccount("gpt-6.3-astra", "go"), false);
    assert.equal(isModelAllowedForAccount("gpt-6.3-astra", "plus"), true);
    assert.deepEqual(
      getModelsForPlanTier("plus"),
      models.filter((model) => !model.proOnly),
    );
  });

  test("pro unlocks the whole catalog", () => {
    for (const model of models) {
      assert.equal(isModelAllowedForAccount(model.value, "pro"), true);
    }
    assert.deepEqual(getModelsForPlanTier("pro"), models);
  });

  test("retired GPT-5.6 models are no longer in the catalog", () => {
    for (const value of ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]) {
      assert.equal(
        models.some((model) => model.value === value),
        false,
      );
    }
  });

  test("GPT-6.2 Astra / Sol and GPT-6.1 Terra replace the GPT-6 models they supersede", () => {
    for (const value of ["gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol"]) {
      assert.equal(
        models.some((model) => model.value === value),
        false,
      );
    }
    // Tiers follow API cost: Astra ($8) 16x like Claude Fable 5.2, Sol ($2) 4x, Terra ($1) 2x.
    assert.equal(
      getModelTokenMultiplier("gpt-6.2-astra"),
      getModelTokenMultiplier("claude-fable-5.2"),
    );
    assert.equal(getModelTokenMultiplier("gpt-6.2-astra"), 16);
    // GPT-6.3 Astra costs what GPT-6.2 Astra does.
    assert.equal(getModelTokenMultiplier("gpt-6.3-astra"), 16);
    assert.equal(getModelTokenMultiplier("gpt-6.2-sol"), 4);
    assert.equal(getModelTokenMultiplier("gpt-6.1-terra"), 2);
    // Astra and Sol reject `none`; Terra accepts it.
    for (const value of ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"]) {
      const efforts = models.find((model) => model.value === value)?.efforts;
      assert.deepEqual(efforts, ["low", "medium", "high", "xhigh", "max"]);
    }
    assert.deepEqual(models.find((model) => model.value === "gpt-6.1-terra")?.efforts, [
      "none",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  });

  test("DeepSeek V4.1 Flash is a Tier 2 model of the Free plan", () => {
    const model = models.find((candidate) => candidate.value === "deepseek-v4.1-flash");
    assert.equal(model?.author, "deepseek");
    assert.equal(model?.provider, "deni");
    // 2x, like GPT-6.1 Terra: the 1x it launched with was a campaign rate.
    assert.equal(model?.usageTier, 2);
    assert.equal(getModelTokenMultiplier("deepseek-v4.1-flash"), 2);
    assert.deepEqual(model?.efforts, ["low", "high", "max"]);
    assert.equal(isModelAllowedForAccount("deepseek-v4.1-flash", "free"), true);
    // The long-context surcharge is OpenAI's.
    assert.equal(getEffectiveTokenMultiplier("deepseek-v4.1-flash", 500_000), 2);
  });

  test("Claude Opus 5.6 and Sonnet 5.6 cost and unlock like the 5.5 models they sit next to", () => {
    for (const [current, previous] of [
      ["claude-opus-5.6", "claude-opus-5.5"],
      ["claude-sonnet-5.6", "claude-sonnet-5.5"],
    ] as const) {
      const model = models.find((candidate) => candidate.value === current);
      assert.equal(model?.author, "anthropic");
      assert.equal(model?.provider, "deni");
      assert.equal(model?.contextWindow, 1_000_000);
      assert.deepEqual(model?.efforts, ["low", "medium", "high", "xhigh", "max"]);
      assert.equal(getModelTokenMultiplier(current), getModelTokenMultiplier(previous));
      // No launch discount, and no OpenAI long-context surcharge.
      assert.equal(getUsagePromotion(current), null);
      assert.equal(getEffectiveTokenMultiplier(current, 500_000), getModelTokenMultiplier(current));
      for (const [tier, verified] of [
        ["free", false],
        ["free", true],
        ["go", false],
        ["plus", false],
      ] as const) {
        assert.equal(
          isModelAllowedForAccount(current, tier, verified),
          isModelAllowedForAccount(previous, tier, verified),
        );
      }
    }
    // Opus $4 per 1M input tokens: 8x. Sonnet $2: 4x.
    assert.equal(getModelTokenMultiplier("claude-opus-5.6"), 8);
    assert.equal(getModelTokenMultiplier("claude-sonnet-5.6"), 4);
    assert.equal(isModelAllowedForAccount("claude-opus-5.6", "free"), false);
    assert.equal(isModelAllowedForAccount("claude-opus-5.6", "go"), true);
  });

  test("offers the current model of each line, and the previous Opus, Sonnet and Astra", () => {
    assert.deepEqual(
      models.map((model) => model.value),
      [
        "claude-opus-5.6",
        "claude-opus-5.5",
        "claude-fable-5.2",
        "claude-sonnet-5.6",
        "claude-sonnet-5.5",
        "claude-haiku-5.5",
        "gpt-6.3-astra",
        "gpt-6.2-astra",
        "gpt-6.2-sol",
        "gpt-6.1-terra",
        "gpt-6-luna",
        "deepseek-v4.1-flash",
      ],
    );
  });

  test("pro mode requires Plus or higher", () => {
    assert.equal(isProModeAllowedForAccount("free"), false);
    assert.equal(isProModeAllowedForAccount(null), false);
    assert.equal(isProModeAllowedForAccount("go"), false);
    assert.equal(isProModeAllowedForAccount("plus"), true);
    assert.equal(isProModeAllowedForAccount("pro"), true);
  });

  test("guest catalog remains restricted", () => {
    assert.deepEqual(
      getModelsForGuest().map((model) => model.value),
      ["claude-haiku-5.5"],
    );
  });
});

describe("usage promotions", () => {
  const during = new Date("2026-11-20T12:00:00+09:00");
  const lastMoment = new Date("2026-12-01T23:59:59+09:00");
  const after = new Date("2026-12-02T00:00:00+09:00");

  test("v8 launch: Opus 5.5 counts half and Fable 5.2 three quarters through Dec 1 (JST)", () => {
    for (const [model, factor] of [
      ["claude-opus-5.5", 0.5],
      ["claude-fable-5.2", 0.75],
    ] as const) {
      assert.equal(getUsagePromotion(model, during)?.factor, factor);
      assert.equal(getUsagePromotion(model, lastMoment)?.factor, factor);
      assert.equal(
        getEffectiveTokenMultiplier(model, undefined, { now: during }),
        getModelTokenMultiplier(model) * factor,
      );
    }
  });

  test("after the end, and for other models, usage counts in full", () => {
    for (const model of ["claude-fable-5.2", "claude-opus-5.5"]) {
      assert.equal(getUsagePromotion(model, after), null);
      assert.equal(
        getEffectiveTokenMultiplier(model, undefined, { now: after }),
        getModelTokenMultiplier(model),
      );
    }
    for (const model of ["claude-haiku-5.5", "claude-sonnet-5.5", "gpt-6-luna"]) {
      assert.equal(getUsagePromotion(model, during), null);
    }
  });
});
