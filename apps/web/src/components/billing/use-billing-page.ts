import { useRouter } from "@/lib/navigation";
import { useExtracted, useLocale } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { startTransition, useEffect, useState } from "react";
import { toast } from "sonner";
import type { BillingPlanId, ClientPlan, IndividualPlanId } from "@/lib/billing";
import { isIndividualPlanId, isMaxPlan, isTeamPlan, MAX_PLAN_NAME } from "@/lib/billing";
import type { CancellationFeedback } from "@/lib/cancellation-feedback";
import { formatAppDate } from "@/lib/format-date";
import { trpc } from "@/lib/trpc/react";
import { settingsUsageQueryOptions } from "@/lib/usage-query-options";
import { ACTIVE_STATUSES, getOfferPercentOff, useBillingReceiptCopy } from "./billing-utils";
import type { SubscriptionReceiptData } from "./subscription-receipt-data";

export function useBillingPage() {
  const t = useExtracted();
  const locale = useLocale();
  const localizeError = useLocalizeError();
  const { push } = useRouter();
  const [changeTarget, setChangeTarget] = useState<ClientPlan | null>(null);
  // null follows the default: yearly while a limited-time offer is running, else monthly.
  // One billing interval for every plan in the list (the plans section's toggle).
  const [intervalChoice, setPlanInterval] = useState<"monthly" | "yearly" | null>(null);
  const [hasAgreed, setHasAgreed] = useState(false);
  const [pendingPlanId, setPendingPlanId] = useState<IndividualPlanId | null>(null);
  // The amount chosen on Max for the change being confirmed.
  const [pendingQuantity, setPendingQuantity] = useState<number | undefined>(undefined);

  const estimateQuery = trpc.billing.estimatePlanChange.useQuery(
    { planId: pendingPlanId ?? "plus_monthly", quantity: pendingQuantity },
    {
      enabled: Boolean(pendingPlanId),
      refetchOnWindowFocus: false,
      retry: false,
    },
  );

  const isChangePlanOpen =
    pendingPlanId !== null &&
    !estimateQuery.isFetching &&
    (estimateQuery.data !== undefined || estimateQuery.error !== null);

  const handleChangePlanClick = (plan: ClientPlan, quantity?: number) => {
    setChangeTarget(plan);
    if (isIndividualPlanId(plan.id)) {
      setPendingQuantity(quantity);
      setPendingPlanId(plan.id);
    }
  };

  const createCheckout = trpc.billing.createCheckoutSession.useMutation();

  const handleCheckout = async (planId: IndividualPlanId, quantity?: number) => {
    try {
      const result = await createCheckout.mutateAsync({ planId, quantity });
      startTransition(() => {
        push(`/settings/billing/checkout/${result.sessionId}`);
      });
    } catch (error) {
      toast.error(localizeError(error, t("Unable to load checkout.")));
    }
  };

  const utils = trpc.useUtils();
  const statusQuery = trpc.billing.status.useQuery(undefined, {
    staleTime: 60_000,
  });
  const plansQuery = trpc.billing.plans.useQuery();
  const usageQuery = trpc.billing.usage.useQuery(undefined, {
    ...settingsUsageQueryOptions,
  });

  const portal = trpc.billing.createPortalSession.useMutation({
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      toast.error(t("Stripe did not return a billing portal URL."));
    },
    onError: (error) => toast.error(localizeError(error)),
  });

  const changePlan = trpc.billing.changePlan.useMutation({
    onSuccess: async (result) => {
      toast.success(
        result.pendingPlanChange
          ? t("Your plan will change on {date}.", {
              date: formatAppDate(result.pendingPlanChange.effectiveAt, locale, {
                month: "short",
                day: "numeric",
              }),
            })
          : t("Plan updated."),
      );
      await utils.billing.status.invalidate();
      await utils.billing.maxModeStatus.invalidate();
      await utils.billing.usage.invalidate();
    },
    onError: (error) => toast.error(localizeError(error)),
    onSettled: () => {
      setChangeTarget(null);
      setPendingPlanId(null);
      setPendingQuantity(undefined);
      setHasAgreed(false);
    },
  });

  const cancelPlanChange = trpc.billing.cancelPlanChange.useMutation({
    onSuccess: async () => {
      toast.success(t("Your current plan will renew."));
      await utils.billing.status.invalidate();
    },
    onError: (error) => toast.error(localizeError(error)),
  });

  const handleDialogOpenChange = (open: boolean) => {
    if (changePlan.isPending) return;
    if (!open) {
      setHasAgreed(false);
      setPendingPlanId(null);
      setPendingQuantity(undefined);
      setChangeTarget(null);
    }
  };

  const handleConfirmChangePlan = (planId: IndividualPlanId) => {
    changePlan.mutate({ planId, quantity: pendingQuantity });
  };

  const [shredOpen, setShredOpen] = useState(false);
  // The cancel survey answer, sent when the shredder runs the cancellation.
  const [cancelFeedback, setCancelFeedback] = useState<CancellationFeedback>({});
  const getReceiptCopy = useBillingReceiptCopy();

  const handleCancelClick = (feedback: CancellationFeedback) => {
    setCancelFeedback(feedback);
    setShredOpen(true);
  };

  const cancel = trpc.billing.cancelSubscription.useMutation({
    onSuccess: async () => {
      await utils.billing.status.invalidate();
      await utils.billing.maxModeStatus.invalidate();
      await utils.billing.usage.invalidate();
    },
  });

  const resume = trpc.billing.resumeSubscription.useMutation({
    onSuccess: async () => {
      toast.success(t("Subscription resumed."));
      await utils.billing.status.invalidate();
      await utils.billing.maxModeStatus.invalidate();
      await utils.billing.usage.invalidate();
    },
    onError: (error) => toast.error(localizeError(error)),
  });

  const maxModeQuery = trpc.billing.maxModeStatus.useQuery(undefined, {
    staleTime: 60_000,
  });

  const enableMaxMode = trpc.billing.enableMaxMode.useMutation({
    onSuccess: async () => {
      toast.success(t("Max Mode enabled."));
      await utils.billing.maxModeStatus.invalidate();
      await utils.billing.usage.invalidate();
    },
    onError: (error) => toast.error(localizeError(error)),
  });

  const disableMaxMode = trpc.billing.disableMaxMode.useMutation({
    onSuccess: async () => {
      toast.success(t("Max Mode disabled."));
      await utils.billing.maxModeStatus.invalidate();
      await utils.billing.usage.invalidate();
    },
    onError: (error) => toast.error(localizeError(error)),
  });

  // Back from a credit checkout opened before credits stopped being sold: the webhook
  // may still be granting the credits.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("credits") !== "success") return;
    toast.success(t("Credits purchased. They appear here once the payment is confirmed."));
    url.searchParams.delete("credits");
    window.history.replaceState(window.history.state, "", url);
    const timeout = setTimeout(() => {
      void utils.billing.maxModeStatus.invalidate();
      void utils.billing.usage.invalidate();
    }, 3_000);
    return () => clearTimeout(timeout);
  }, [t, utils]);

  const handleMaxModeToggle = (enabled: boolean) => {
    if (enabled) {
      if (!maxModeQuery.data?.eligible) return;
      enableMaxMode.mutate();
    } else {
      disableMaxMode.mutate();
    }
  };

  const statusLabel = statusQuery.data?.status ?? "inactive";
  const rawPlanId = (statusQuery.data?.planId as BillingPlanId) ?? undefined;
  const currentPeriodEnd = statusQuery.data?.currentPeriodEnd;
  const isSubscribed =
    ACTIVE_STATUSES.has(statusLabel) ||
    (statusLabel === "canceled" &&
      currentPeriodEnd != null &&
      new Date(currentPeriodEnd).getTime() > Date.now());
  const activePlanId = isSubscribed ? rawPlanId : undefined;
  const isOnTeamPlan =
    statusQuery.data?.isTeamPlan === true && rawPlanId ? isTeamPlan(rawPlanId) : false;
  const usage = usageQuery.data?.usage ?? [];
  const usageTier = usageQuery.data?.tier ?? "free";
  // Go at no charge through a verified educational address.
  const isEducation = usageQuery.data?.education === true;
  const usageTierLabel = (() => {
    // Max carries the Pro tier's limits; it is named by its plan.
    if (isMaxPlan(usageQuery.data?.planId)) return MAX_PLAN_NAME;
    switch (usageTier) {
      case "go":
        return t("Go");
      case "plus":
        return t("Plus");
      case "pro":
        return t("Pro");
      default:
        return t("Free");
    }
  })();

  const planMap = new Map((plansQuery.data?.plans ?? []).map((plan) => [plan.id, plan]));
  const currentPlan = activePlanId ? planMap.get(activePlanId) : undefined;
  const isSubscription = statusQuery.data?.mode === "subscription";
  const hasActiveSubscription = isSubscribed && isSubscription;
  const cancelAt = statusQuery.data?.cancelAt;
  const cancelDate =
    typeof cancelAt === "number" && isSubscription
      ? cancelAt
      : statusLabel === "canceled" && isSubscribed && isSubscription && currentPeriodEnd
        ? Math.floor(new Date(currentPeriodEnd).getTime() / 1000)
        : null;

  const loading = statusQuery.isLoading || plansQuery.isLoading;
  const errored = statusQuery.error ?? plansQuery.error;
  const allPlans = plansQuery.data?.plans ?? [];

  const goMonthly = allPlans.find((p) => p.id === "go_monthly");
  const plusMonthly = allPlans.find((p) => p.id === "plus_monthly");
  const plusYearly = allPlans.find((p) => p.id === "plus_yearly");
  const proMonthly = allPlans.find((p) => p.id === "pro_monthly");
  const proYearly = allPlans.find((p) => p.id === "pro_yearly");
  const maxPlan = allPlans.find((p) => isMaxPlan(p.id));
  // The amount paid on Max now; null on every other plan.
  const maxQuantity = isMaxPlan(activePlanId) ? (statusQuery.data?.planQuantity ?? null) : null;

  const offerPercents = allPlans.map(getOfferPercentOff).filter((percent) => percent > 0);
  const flashOfferLimit = allPlans.find((p) => getOfferPercentOff(p) > 0)?.limitedTimeOffer;
  const flashOfferEndsAt = flashOfferLimit?.kind === "timer" ? flashOfferLimit.endsAt : null;
  const flashOffer =
    flashOfferLimit && !isOnTeamPlan && !hasActiveSubscription
      ? {
          limit: flashOfferLimit,
          percentOff: Math.max(...offerPercents),
          isUpTo: Math.min(...offerPercents) !== Math.max(...offerPercents),
        }
      : null;

  // Refetch when the offer expires so cards drop back to regular prices.
  useEffect(() => {
    if (!flashOfferEndsAt) return;
    const timeout = setTimeout(
      () => void utils.billing.plans.invalidate(),
      Math.max(0, new Date(flashOfferEndsAt).getTime() - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [flashOfferEndsAt, utils]);

  const defaultInterval = flashOffer ? "yearly" : "monthly";
  const planInterval = intervalChoice ?? defaultInterval;
  const showYearlyPlans = () => setPlanInterval("yearly");

  const selectedPlusPlan = planInterval === "monthly" ? plusMonthly : plusYearly;
  const selectedProPlan = planInterval === "monthly" ? proMonthly : proYearly;
  // One shared pool: the summary has a single usage entry.
  const usageItem = usage[0];
  // What the plan costs per period; on Max the listed amount is the price of one unit.
  const currentPlanAmount =
    currentPlan?.amount == null ? null : currentPlan.amount * (maxQuantity ?? 1);
  const cancelReceipt = {
    sessionId: statusQuery.data?.stripeCustomerId ?? activePlanId ?? "cancel",
    ...getReceiptCopy(activePlanId, "/settings/billing", t("Home")),
    amountTotal: currentPlanAmount ?? 0,
    amountSubtotal: currentPlanAmount,
    amountTax: null,
    amountDiscount: null,
    currency: currentPlan?.currency ?? "usd",
    paymentMethodBrand: null,
    paymentMethodLast4: null,
    paidAt: statusQuery.data?.currentPeriodEnd ?? null,
  } satisfies SubscriptionReceiptData;

  return {
    activePlanId,
    usageItem,
    cancel,
    cancelFeedback,
    cancelDate,
    cancelPlanChange,
    cancelReceipt,
    changePlan,
    changeTarget,
    createCheckout,
    currentPlan,
    disableMaxMode,
    enableMaxMode,
    estimateQuery,
    errored,
    flashOffer,
    handleChangePlanClick,
    handleCancelClick,
    handleCheckout,
    handleConfirmChangePlan,
    handleDialogOpenChange,
    handleMaxModeToggle,
    hasActiveSubscription,
    hasAgreed,
    isChangePlanOpen,
    isEducation,
    isOnTeamPlan,
    isSubscribed,
    goMonthly,
    loading,
    maxModeQuery,
    maxPlan,
    maxQuantity,
    pendingPlanId,
    pendingQuantity,
    planInterval,
    plusMonthly,
    portal,
    proMonthly,
    rawPlanId,
    resume,
    selectedPlusPlan,
    selectedProPlan,
    setHasAgreed,
    setPlanInterval,
    setShredOpen,
    showYearlyPlans,
    shredOpen,
    statusQuery,
    usageQuery,
    usageTier,
    usageTierLabel,
  };
}
