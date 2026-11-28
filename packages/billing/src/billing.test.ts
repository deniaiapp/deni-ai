import { describe, expect, test } from "vitest";
import {
  ALLOWED_EDU_DOMAIN_SUFFIXES,
  computeWeightedTokens,
  DEFAULT_TOKEN_USAGE_WEIGHTS,
  extractEmailDomain,
  FLAGGED_FREE_POOL_USD,
  getMaxPlanChangeKind,
  getPlanChangeKind,
  getPlanTier,
  getUpgradeBilling,
  getUsageTierMultiplier,
  isAllowedEducationalDomain,
  isEducationalEmail,
  isMaxPlanQuantity,
  LEGACY_USAGE_POOL_USD,
  MAX_PLAN_ID,
  MAX_PLAN_MAX_QUANTITY,
  MAX_PLAN_MIN_QUANTITY,
  maxPlanPoolUsd,
  parseTokenUsageWeight,
  planFamilyTier,
  planPoolUsd,
  resolveTokenUsageWeights,
  USAGE_POOL_CHANGE_AT,
  USAGE_POOL_USD,
  USAGE_TIER_MULTIPLIERS,
  USAGE_UNITS_PER_USD,
  USAGE_UNITS_PER_USD_MICRO,
  usageUnitsToUsd,
  usdToUsageUnits,
  VERIFIED_FREE_POOL_USD,
} from "./index";

// These values are billing policy: changing one changes what users are charged
// in both Deni AI chat and Flixa, so the test pins them explicitly.
describe("usage pool", () => {
  test("pool sizes per plan", () => {
    expect(USAGE_POOL_USD).toEqual({ free: 10, go: 30, plus: 70, pro: 150 });
    expect(LEGACY_USAGE_POOL_USD).toEqual({ plus: 100, pro: 200 });
    expect(USAGE_POOL_CHANGE_AT.toISOString()).toBe("2026-11-30T15:00:00.000Z");
    expect(VERIFIED_FREE_POOL_USD).toBe(15);
    expect(FLAGGED_FREE_POOL_USD).toBe(2);
  });

  test("units per USD", () => {
    expect(USAGE_UNITS_PER_USD).toBe(2_000_000);
    expect(USAGE_UNITS_PER_USD_MICRO).toBe(2);
    expect(usdToUsageUnits(USAGE_POOL_USD.pro)).toBe(300_000_000);
    expect(usdToUsageUnits(0.0000003)).toBe(1);
    expect(usageUnitsToUsd(1_000_000)).toBe(0.5);
  });
});

describe("Max plan", () => {
  test("the pool follows the amount: $10 per unit up to 20 units, then $5", () => {
    expect([MAX_PLAN_MIN_QUANTITY, MAX_PLAN_MAX_QUANTITY]).toEqual([12, 30]);
    expect(maxPlanPoolUsd(12)).toBe(200);
    expect(maxPlanPoolUsd(13)).toBe(210);
    expect(maxPlanPoolUsd(20)).toBe(280);
    expect(maxPlanPoolUsd(21)).toBe(285);
    expect(maxPlanPoolUsd(30)).toBe(330);
  });

  test("only whole amounts from 12 to 30 units are sold", () => {
    expect([12, 20, 30].every(isMaxPlanQuantity)).toBe(true);
    for (const quantity of [null, undefined, 0, 1, 11, 31, 12.5, Number.NaN]) {
      expect(isMaxPlanQuantity(quantity)).toBe(false);
    }
    expect(() => maxPlanPoolUsd(11)).toThrow();
  });

  test("Max carries Pro limits, but not at an amount it is not sold at", () => {
    expect(getPlanTier(MAX_PLAN_ID)).toBe("max");
    expect(planFamilyTier("max", 12)).toBe("pro");
    expect(planFamilyTier("max", 1)).toBe("free");
    expect(planFamilyTier("max", null)).toBe("free");
    expect(planFamilyTier("team")).toBe("pro");
    expect(planFamilyTier("plus")).toBe("plus");
    expect(planFamilyTier(null)).toBe("free");
  });

  test("raising the amount applies now, lowering it at the end of the period", () => {
    expect(getMaxPlanChangeKind(12, 13)).toBe("raise");
    expect(getMaxPlanChangeKind(20, 12)).toBe("lower");
    expect(getMaxPlanChangeKind(15, 15)).toBe("none");
  });
});

describe("plan pool", () => {
  const at = (iso: string) => new Date(iso);

  test("Go and Max do not depend on when the period started", () => {
    const cycleEnd = at("2026-12-05T00:00:00Z");
    const now = at("2026-11-20T00:00:00Z");
    expect(planPoolUsd({ planId: "go_monthly", cycleEnd }, now)).toBe(30);
    expect(planPoolUsd({ planId: MAX_PLAN_ID, quantity: 25, cycleEnd }, now)).toBe(305);
    expect(planPoolUsd({ planId: MAX_PLAN_ID, quantity: 5, cycleEnd }, now)).toBeNull();
    expect(planPoolUsd({ planId: "max_monthly", cycleEnd }, now)).toBeNull();
    expect(planPoolUsd({ planId: null }, now)).toBeNull();
  });

  test("a monthly period that started before the change keeps the old pool until it ends", () => {
    const cycleEnd = at("2026-12-20T00:00:00Z");
    const plus = { planId: "plus_monthly", cycleEnd };
    const pro = { planId: "pro_monthly", cycleEnd };
    expect(planPoolUsd(plus, at("2026-12-10T00:00:00Z"))).toBe(100);
    expect(planPoolUsd(pro, at("2026-12-10T00:00:00Z"))).toBe(200);
    // Renewed on Dec 20 (even before the webhook records it): the current pool.
    expect(planPoolUsd(plus, at("2026-12-20T00:00:00Z"))).toBe(70);
    expect(planPoolUsd(pro, at("2026-12-20T00:00:00Z"))).toBe(150);
  });

  test("a period that starts at or after the change gets the current pool", () => {
    const now = at("2026-12-01T00:00:00+09:00");
    const startsAtChange = { planId: "plus_monthly", cycleEnd: at("2027-01-01T00:00:00+09:00") };
    const startsJustBefore = { planId: "plus_monthly", cycleEnd: at("2026-12-31T23:59:59+09:00") };
    const team = { planId: "pro_team_monthly", cycleEnd: at("2027-01-15T00:00:00Z") };
    expect(planPoolUsd(startsAtChange, now)).toBe(70);
    expect(planPoolUsd(startsJustBefore, now)).toBe(100);
    expect(planPoolUsd(team, at("2026-12-20T00:00:00Z"))).toBe(150);
    // Without a recorded period there is nothing older to honour.
    expect(planPoolUsd({ planId: "pro_monthly", cycleEnd: null }, now)).toBe(150);
  });

  test("a yearly plan keeps the old pool until its year ends", () => {
    const yearly = { planId: "pro_yearly", cycleEnd: at("2027-06-15T00:00:00Z") };
    expect(planPoolUsd(yearly, at("2026-12-10T00:00:00Z"))).toBe(200);
    expect(planPoolUsd(yearly, at("2027-06-14T23:59:59Z"))).toBe(200);
    expect(planPoolUsd(yearly, at("2027-06-15T00:00:00Z"))).toBe(150);
    // Bought after the change.
    const boughtAfter = { planId: "plus_yearly", cycleEnd: at("2027-12-02T00:00:00Z") };
    expect(planPoolUsd(boughtAfter, at("2026-12-10T00:00:00Z"))).toBe(70);
  });
});

describe("usage tiers", () => {
  test("multiplier ladder", () => {
    expect(USAGE_TIER_MULTIPLIERS).toEqual({
      1: 1,
      2: 2,
      3: 4,
      4: 8,
      5: 16,
    });
  });

  test("an unset tier counts as Tier 1", () => {
    expect(getUsageTierMultiplier(undefined)).toBe(1);
    expect(getUsageTierMultiplier(4)).toBe(8);
  });
});

describe("token weighting", () => {
  test("defaults", () => {
    expect(DEFAULT_TOKEN_USAGE_WEIGHTS).toEqual({
      input: 1,
      cacheRead: 0.1,
      cacheWrite: 1.25,
      output: 5,
    });
    expect(resolveTokenUsageWeights({})).toEqual(DEFAULT_TOKEN_USAGE_WEIGHTS);
  });

  test("overrides keep parseFloat semantics and reject invalid values", () => {
    expect(parseTokenUsageWeight("", 3)).toBe(3);
    expect(parseTokenUsageWeight(undefined, 3)).toBe(3);
    expect(parseTokenUsageWeight("0", 3)).toBe(0);
    expect(parseTokenUsageWeight("2x", 3)).toBe(2);
    expect(parseTokenUsageWeight("-1", 3)).toBe(3);
    expect(parseTokenUsageWeight("Infinity", 3)).toBe(3);
    expect(parseTokenUsageWeight("abc", 3)).toBe(3);
    expect(
      resolveTokenUsageWeights({
        FLIXA_USAGE_WEIGHT_INPUT: "2",
        FLIXA_USAGE_WEIGHT_CACHE_READ: "0.2",
        FLIXA_USAGE_WEIGHT_CACHE_WRITE: "",
        FLIXA_USAGE_WEIGHT_OUTPUT: "-5",
      }),
    ).toEqual({ input: 2, cacheRead: 0.2, cacheWrite: 1.25, output: 5 });
  });

  test("weighted tokens round up", () => {
    expect(
      computeWeightedTokens(
        { input: 100, cacheRead: 1_001, cacheWrite: 10, output: 20 },
        DEFAULT_TOKEN_USAGE_WEIGHTS,
      ),
    ).toBe(Math.ceil(100 + 100.1 + 12.5 + 100));
  });
});

describe("education domains", () => {
  test("restricted-registration suffixes", () => {
    expect(ALLOWED_EDU_DOMAIN_SUFFIXES).toEqual([
      "edu",
      "ac.jp",
      "ed.jp",
      "ac.uk",
      "sch.uk",
      "edu.au",
      "ac.nz",
      "ac.kr",
      "edu.tw",
      "edu.sg",
      "edu.hk",
    ]);
  });

  test.each([
    ["student@mit.edu", true],
    ["a@cs.stanford.edu", true],
    ["a@U-Tokyo.AC.JP", true],
    ["a@school.ed.jp.", true],
    ["a@ox.ac.uk", true],
    ["a@edu", false],
    ["a@cmuk.edu.kg", false],
    ["a@foo.edu.co", false],
    ["a@something.ac", false],
    ["not-an-email", false],
    ["@mit.edu", false],
  ])("isEducationalEmail(%s) = %s", (email, expected) => {
    expect(isEducationalEmail(email)).toBe(expected);
  });

  test("domain helpers", () => {
    expect(extractEmailDomain(" User@Example.COM.. ")).toBe("example.com");
    expect(extractEmailDomain("user@")).toBeNull();
    expect(isAllowedEducationalDomain("edu")).toBe(false);
  });
});

describe("plan changes", () => {
  test("a higher tier, or yearly instead of monthly, is an upgrade", () => {
    expect(getPlanChangeKind("go_monthly", "plus_monthly")).toBe("upgrade");
    expect(getPlanChangeKind("plus_yearly", "pro_monthly")).toBe("upgrade");
    expect(getPlanChangeKind("plus_monthly", "plus_yearly")).toBe("upgrade");
    expect(getPlanChangeKind("pro_team_monthly", "pro_team_yearly")).toBe("upgrade");
    // A removed plan counts as below every plan.
    expect(getPlanChangeKind("max_monthly", "go_monthly")).toBe("upgrade");
  });

  test("a lower tier, or monthly instead of yearly, is a downgrade", () => {
    expect(getPlanChangeKind("pro_monthly", "plus_monthly")).toBe("downgrade");
    expect(getPlanChangeKind("pro_monthly", "plus_yearly")).toBe("downgrade");
    expect(getPlanChangeKind("plus_yearly", "plus_monthly")).toBe("downgrade");
    expect(getPlanChangeKind("pro_team_yearly", "pro_team_monthly")).toBe("downgrade");
  });

  test("an upgrade within the same billing interval keeps the billing cycle", () => {
    // Monthly: the whole difference for the period.
    expect(getUpgradeBilling("go_monthly", "plus_monthly")).toBe("period_difference");
    expect(getUpgradeBilling("plus_monthly", "pro_monthly")).toBe("period_difference");
    expect(getUpgradeBilling("pro_monthly", MAX_PLAN_ID)).toBe("period_difference");
    expect(getUpgradeBilling(MAX_PLAN_ID, MAX_PLAN_ID)).toBe("period_difference");
    // Yearly: the difference for the time left in the year.
    expect(getUpgradeBilling("plus_yearly", "pro_yearly")).toBe("prorated_difference");
  });

  test("an upgrade that changes the billing interval starts a new cycle", () => {
    expect(getUpgradeBilling("plus_monthly", "plus_yearly")).toBe("new_cycle");
    expect(getUpgradeBilling("plus_monthly", "pro_yearly")).toBe("new_cycle");
    expect(getUpgradeBilling("plus_yearly", "pro_monthly")).toBe("new_cycle");
    expect(getUpgradeBilling("pro_yearly", MAX_PLAN_ID)).toBe("new_cycle");
    // A plan this build does not know has no interval to keep.
    expect(getUpgradeBilling("max_monthly", "go_monthly")).toBe("new_cycle");
    expect(getUpgradeBilling(null, "pro_monthly")).toBe("new_cycle");
  });

  test("Max is above every other plan", () => {
    expect(getPlanChangeKind("pro_yearly", MAX_PLAN_ID)).toBe("upgrade");
    expect(getPlanChangeKind("pro_team_yearly", MAX_PLAN_ID)).toBe("upgrade");
    expect(getPlanChangeKind(MAX_PLAN_ID, "pro_monthly")).toBe("downgrade");
    expect(getPlanChangeKind(MAX_PLAN_ID, "go_monthly")).toBe("downgrade");
  });

  test("the same plan is no change", () => {
    expect(getPlanChangeKind(MAX_PLAN_ID, MAX_PLAN_ID)).toBe("none");
    expect(getPlanChangeKind("pro_monthly", "pro_monthly")).toBe("none");
  });
});
