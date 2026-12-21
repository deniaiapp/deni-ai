import { useExtracted } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { toast } from "sonner";
import type { ModelOption } from "@/components/chat/chat-composer";
import { usePlatformCapabilities } from "@/components/platform-capabilities-provider";
import { isMaxPlan, MAX_PLAN_NAME } from "@/lib/billing";
import { useTRPC } from "@/lib/trpc/react";
import { liveUsageQueryOptions } from "@/lib/usage-query-options";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

export function useUsageStatus(params: {
  model: string;
  availableModels: ModelOption[];
  /** Pro mode on a Pro-capable model (its usage is scaled, from the same pool). */
  proMode?: boolean;
}) {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const { model, availableModels } = params;
  const { features } = usePlatformCapabilities();

  const usageQuery = useQuery(
    trpc.billing.usage.queryOptions(undefined, {
      ...liveUsageQueryOptions,
    }),
  );

  const selectedModel = availableModels.find((m) => m.value === model);
  // One shared pool: the summary's single usage entry is what is left of it.
  const categoryUsage = usageQuery.data?.usage[0];
  const remainingUsage = categoryUsage?.remaining;
  const usageLimit = categoryUsage?.limit;
  const usageTier = usageQuery.data?.tier ?? "free";
  const isSignupLimited = usageQuery.data?.signupLimited ?? false;

  const remainingPercent =
    remainingUsage == null || usageLimit == null || usageLimit <= 0
      ? null
      : Math.max(0, Math.min(100, (remainingUsage / usageLimit) * 100));
  const remaining = remainingUsage;
  const limit = usageLimit;
  const lowUsageThreshold =
    remaining == null || limit == null ? null : Math.max(3, Math.min(20, Math.ceil(limit * 0.1)));

  const maxModeEnabled = features.billing && (usageQuery.data?.maxModeEnabled ?? false);
  const isUsageLow =
    !maxModeEnabled &&
    remainingUsage !== null &&
    remainingUsage !== undefined &&
    usageLimit !== null &&
    usageLimit !== undefined &&
    lowUsageThreshold !== null &&
    remainingUsage > 0 &&
    remainingUsage <= lowUsageThreshold;
  const isUsageBlocked =
    !maxModeEnabled &&
    remainingUsage !== null &&
    remainingUsage !== undefined &&
    remainingUsage <= 0;
  const usageTierLabel = isMaxPlan(usageQuery.data?.planId)
    ? MAX_PLAN_NAME
    : usageTier === "free"
      ? t("Free")
      : usageTier === "go"
        ? t("Go")
        : usageTier === "plus"
          ? t("Plus")
          : t("Pro");
  const maxModeEligible = features.billing && (usageQuery.data?.maxModeEligible ?? false);
  const hasMaxModeCredits = (usageQuery.data?.maxModeCredits ?? 0) > 0;
  // Max Mode spends prepaid credits, which are no longer sold: it is offered only to
  // an account that still has some. Without credits the way on is a larger plan.
  const canEnableMaxMode =
    features.billing && maxModeEligible && !maxModeEnabled && isUsageBlocked && hasMaxModeCredits;
  const isSubmitBlocked = !selectedModel || (isUsageBlocked && !maxModeEnabled);

  const queryClient = useQueryClient();
  const enableMaxMode = useMutation(
    trpc.billing.enableMaxMode.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Max Mode enabled."));
        await Promise.all([
          usageQuery.refetch(),
          queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter()),
          queryClient.invalidateQueries(trpc.billing.usage.pathFilter()),
        ]);
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  return {
    usageQuery,
    selectedModel,
    usageTier,
    isSignupLimited,
    isUsageLow,
    isUsageBlocked,
    canEnableMaxMode,
    isSubmitBlocked,
    usageTierLabel,
    remainingUsage,
    remainingPercent,
    enableMaxMode,
  };
}
