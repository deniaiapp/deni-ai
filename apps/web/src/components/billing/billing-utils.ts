import type { BillingPlanId, ClientPlan } from "@/lib/billing";
import { getPlanTier, MAX_PLAN_NAME } from "@/lib/billing";
import { formatMinorCurrency } from "@/lib/currency";
import { useExtracted, useLocale } from "use-intl";

// `past_due` still has its plan (the server and the usage engine count it), so the
// page must show it as subscribed: otherwise it reads "Free" and offers a checkout
// the server refuses.
export const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due", "paid"]);

/**
 * Whether a billing status still grants its plan: a running subscription, or one
 * set to cancel whose paid period has not ended. An ended row keeps its plan id,
 * dates and cancel date, so read those only when this holds.
 */
export function isLiveBillingStatus(
  status: string | null | undefined,
  currentPeriodEnd: Date | string | null | undefined,
) {
  if (ACTIVE_STATUSES.has(status ?? "")) return true;
  return (
    status === "canceled" &&
    currentPeriodEnd != null &&
    new Date(currentPeriodEnd).getTime() > Date.now()
  );
}
export const BILLING_PLANS_SECTION_ID = "billing-plans";

export function useFormatPriceLabel() {
  const t = useExtracted();
  const locale = useLocale();
  return (plan: ClientPlan) => {
    const mode = plan.mode ?? "subscription";
    if (!plan.amount || !plan.currency) {
      return t("Set price in Stripe");
    }

    const base = formatMinorCurrency(
      plan.amount,
      plan.currency,
      {
        currencyDisplay: "code",
        maximumFractionDigits: 0,
      },
      locale,
    );

    if (mode === "payment") {
      return t("{price} one-time", { price: base });
    }

    if (!plan.interval) {
      return base;
    }

    const localizedInterval =
      plan.interval === "month" ? t("month") : plan.interval === "year" ? t("year") : plan.interval;

    const interval =
      plan.intervalCount && plan.intervalCount > 1
        ? `${plan.intervalCount} ${localizedInterval}`
        : localizedInterval;

    return t("{price}/{interval}", { price: base, interval });
  };
}

export function useFormatCurrencyMinor() {
  const locale = useLocale();
  return (amountMinor: number, currency?: string | null) =>
    formatMinorCurrency(amountMinor, currency, { currencyDisplay: "code" }, locale);
}

export function calculateYearlySavingsPercent(
  yearlyPlan?: ClientPlan | null,
  monthlyPlan?: ClientPlan | null,
) {
  if (
    !yearlyPlan?.amount ||
    !monthlyPlan?.amount ||
    yearlyPlan.currency !== monthlyPlan.currency ||
    monthlyPlan.amount <= 0
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.round(((monthlyPlan.amount * 12 - yearlyPlan.amount) / (monthlyPlan.amount * 12)) * 100),
  );
}

export function usePlanIntervalLabel() {
  const t = useExtracted();
  return (planId: BillingPlanId) => {
    if (planId.endsWith("_monthly")) {
      return t("Monthly");
    }
    if (planId.endsWith("_yearly")) {
      return t("Yearly");
    }
    return "";
  };
}

export function useBillingReceiptCopy() {
  const t = useExtracted();
  const getTierLabel = useTierLabel();

  return (planId: string | null | undefined, homeHref: string, homeLabel: string) => {
    const tierLabel = planId ? getTierLabel(planId) : t("Checkout");
    const planTitle =
      getPlanTier(planId) === "team" ? t("Pro for Teams") : t("{tier} plan", { tier: tierLabel });
    const planDescription = planId?.endsWith("_yearly")
      ? t("Annual subscription")
      : t("Monthly subscription");

    return {
      planTitle,
      planDescription,
      planLineLabel: planTitle,
      homeHref,
      homeLabel,
    };
  };
}

export function useTierLabel() {
  const t = useExtracted();

  return (planId: string) => {
    const tier = getPlanTier(planId);
    if (tier === "go") {
      return t("Go");
    }
    if (tier === "team") {
      return t("Team");
    }
    if (tier === "pro") {
      return t("Pro");
    }
    if (tier === "max") {
      return MAX_PLAN_NAME;
    }

    return t("Plus");
  };
}

/**
 * Max at a chosen amount ("Max at JPY 1,500/month"), from the Max plan's unit price
 * and the quantity; the plain name when either is missing.
 */
export function useMaxPlanLabel() {
  const t = useExtracted();
  const locale = useLocale();
  return (maxPlan: ClientPlan | null | undefined, quantity: number | null | undefined) => {
    if (!maxPlan?.amount || !maxPlan.currency || !quantity) {
      return MAX_PLAN_NAME;
    }
    return t("Max at {price}/month", {
      price: formatMinorCurrency(
        maxPlan.amount * quantity,
        maxPlan.currency,
        { currencyDisplay: "code" },
        locale,
      ),
    });
  };
}
