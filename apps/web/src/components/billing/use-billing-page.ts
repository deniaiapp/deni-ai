import { useRouter } from "@/lib/navigation";
import { useExtracted, useLocale } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { startTransition, useEffect, useState } from "react";
import { toast } from "sonner";
import type { BillingPlanId, ClientPlan, IndividualPlanId } from "@/lib/billing";
import { isIndividualPlanId, isMaxPlan, isTeamPlan, MAX_PLAN_NAME } from "@/lib/billing";
import type { CancellationFeedback } from "@/lib/cancellation-feedback";
import { formatAppDate } from "@/lib/format-date";
import { useTRPC } from "@/lib/trpc/react";
import { settingsUsageQueryOptions } from "@/lib/usage-query-options";
import { isLiveBillingStatus, useBillingReceiptCopy } from "./billing-utils";
import type { SubscriptionReceiptData } from "./subscription-receipt-data";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

export function useBillingPage() {
  const trpc = useTRPC();
  const t = useExtracted();
  const locale = useLocale();
  const localizeError = useLocalizeError();
  const { push } = useRouter();
  const [changeTarget, setChangeTarget] = useState<ClientPlan | null>(null);
  // null follows the default, monthly.
  // One billing interval for every plan in the list (the plans section's toggle).
  const [intervalChoice, setPlanInterval] = useState<"monthly" | "yearly" | null>(null);
  const [hasAgreed, setHasAgreed] = useState(false);
  const [pendingPlanId, setPendingPlanId] = useState<IndividualPlanId | null>(null);
  // The amount chosen on Max for the change being confirmed.
  const [pendingQuantity, setPendingQuantity] = useState<number | undefined>(undefined);

  const estimateQuery = useQuery(
    trpc.billing.estimatePlanChange.queryOptions(
      { planId: pendingPlanId ?? "plus_monthly", quantity: pendingQuantity },
      {
        enabled: Boolean(pendingPlanId),
        refetchOnWindowFocus: false,
        retry: false,
      },
    ),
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

  const createCheckout = useMutation(trpc.billing.createCheckoutSession.mutationOptions());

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

  const queryClient = useQueryClient();
  const statusQuery = useQuery(
    trpc.billing.status.queryOptions(undefined, {
      staleTime: 60_000,
    }),
  );
  const plansQuery = useQuery(trpc.billing.plans.queryOptions());
  const usageQuery = useQuery(
    trpc.billing.usage.queryOptions(undefined, {
      ...settingsUsageQueryOptions,
    }),
  );

  const portal = useMutation(
    trpc.billing.createPortalSession.mutationOptions({
      onSuccess: (data) => {
        if (data.url) {
          window.location.assign(data.url);
          return;
        }
        toast.error(t("Stripe did not return a billing portal URL."));
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  const changePlan = useMutation(
    trpc.billing.changePlan.mutationOptions({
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
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
      onSettled: () => {
        setChangeTarget(null);
        setPendingPlanId(null);
        setPendingQuantity(undefined);
        setHasAgreed(false);
      },
    }),
  );

  const cancelPlanChange = useMutation(
    trpc.billing.cancelPlanChange.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Your current plan will renew."));
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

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

  const cancel = useMutation(
    trpc.billing.cancelSubscription.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      },
    }),
  );

  const resume = useMutation(
    trpc.billing.resumeSubscription.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Subscription resumed."));
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  const maxModeQuery = useQuery(
    trpc.billing.maxModeStatus.queryOptions(undefined, {
      staleTime: 60_000,
    }),
  );

  const enableMaxMode = useMutation(
    trpc.billing.enableMaxMode.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Max Mode enabled."));
        await queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  const disableMaxMode = useMutation(
    trpc.billing.disableMaxMode.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Max Mode disabled."));
        await queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  // Back from a credit checkout opened before credits stopped being sold: the webhook
  // may still be granting the credits.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("credits") !== "success") return;
    toast.success(t("Credits purchased. They appear here once the payment is confirmed."));
    url.searchParams.delete("credits");
    window.history.replaceState(window.history.state, "", url);
    const timeout = setTimeout(() => {
      void queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter());
      void queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
    }, 3_000);
    return () => clearTimeout(timeout);
  }, [trpc, t, queryClient]);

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
  const isSubscribed = isLiveBillingStatus(statusLabel, currentPeriodEnd);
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
  // An ended subscription can still carry its cancel date; only a running one cancels.
  const cancelDate = !hasActiveSubscription
    ? null
    : typeof cancelAt === "number"
      ? cancelAt
      : statusLabel === "canceled" && currentPeriodEnd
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

  const planInterval = intervalChoice ?? "monthly";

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
    shredOpen,
    statusQuery,
    usageQuery,
    usageTier,
    usageTierLabel,
  };
}
