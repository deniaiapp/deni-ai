import { useState } from "react";
import { useExtracted, useLocale } from "use-intl";
import { type ClientPlan, type IndividualPlanId, MAX_PLAN_NAME } from "@/lib/billing";
import { useBillingPlanCopy } from "@/lib/billing-plan-copy";
import { formatMinorCurrency, minorUnitToMajor } from "@/lib/currency";
import { useFormatPriceParts } from "@/lib/use-format-price-parts";
import { cn } from "@/lib/utils";
import { PlanHighlights } from "./plan-highlights";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@deniai/ui/components/card";
import { Slider } from "@deniai/ui/components/slider";
import { Spinner } from "@deniai/ui/components/spinner";

/**
 * Max: the subscriber sets the monthly amount with a slider and the usage follows it.
 * `plan.amount` is the price of one unit and `plan.quantity` the units it is sold at.
 */
export function MaxPlanCard({
  plan,
  currentQuantity,
  status,
  cancelDate,
  activePlanId,
  changePlan,
  checkout,
  onChangePlanClick,
  onCheckout,
}: {
  plan: ClientPlan & { quantity: { min: number; max: number } };
  /** The amount the account pays now, when it is on Max. */
  currentQuantity: number | null;
  status: {
    isCurrent: boolean;
    hasActiveSubscription: boolean;
    isLoadingEstimate: boolean;
    isOnTeamPlan?: boolean;
  };
  cancelDate: number | null;
  activePlanId: string | undefined;
  changePlan: { isPending: boolean; variables?: { planId: IndividualPlanId } };
  checkout: { isPending: boolean; variables?: { planId: IndividualPlanId } };
  onChangePlanClick: (plan: ClientPlan, quantity: number) => void;
  onCheckout: (planId: IndividualPlanId, quantity: number) => void;
}) {
  const t = useExtracted();
  const locale = useLocale();
  const formatPriceParts = useFormatPriceParts();
  const { min, max } = plan.quantity;
  const [quantity, setQuantity] = useState(currentQuantity ?? min);
  const planCopy = useBillingPlanCopy(plan.id, quantity);

  const isCurrentAmount = status.isCurrent && quantity === currentQuantity;
  const canChange = status.hasActiveSubscription && !cancelDate;
  // Changing the amount or the plan needs a renewing subscription.
  const isBlockedByCancel = Number.isInteger(cancelDate) && Boolean(activePlanId);
  const processing =
    (changePlan.isPending && changePlan.variables?.planId === plan.id) ||
    (checkout.isPending && checkout.variables?.planId === plan.id);
  const busy = processing || status.isLoadingEstimate;

  const formatAmount = (units: number) =>
    plan.amount && plan.currency
      ? formatMinorCurrency(plan.amount * units, plan.currency, { currencyDisplay: "code" }, locale)
      : "";
  const total = plan.amount ? plan.amount * quantity : null;
  // The large price drops decimals, so it is only used for a whole amount.
  const priceParts =
    total && plan.currency && Number.isInteger(minorUnitToMajor(total, plan.currency))
      ? formatPriceParts(total, plan.currency)
      : null;

  const actionLabel = status.isOnTeamPlan
    ? t("Team plan active")
    : isCurrentAmount
      ? t("Current amount")
      : isBlockedByCancel
        ? t("Resume to change")
        : status.isCurrent
          ? t("Change amount")
          : canChange
            ? t("Change plan")
            : t("Subscribe");

  return (
    <Card
      className={cn(
        "gap-6 px-(--card-spacing) @xl/plans:grid @xl/plans:grid-cols-2 @xl/plans:gap-x-8",
        status.isCurrent && "border-foreground ring-1 ring-foreground/10",
      )}
    >
      <div className="flex flex-col gap-4">
        <CardHeader className="px-0">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="font-semibold">{MAX_PLAN_NAME}</CardTitle>
              {status.isCurrent ? (
                <Badge variant="secondary" className="text-xs">
                  {t("Current plan")}
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-xs">
                  {t("Monthly only")}
                </Badge>
              )}
            </div>
            <CardDescription className="text-sm leading-relaxed">
              {planCopy.tagline}
            </CardDescription>
          </div>
        </CardHeader>

        {total ? (
          <div className="flex items-start gap-2">
            {priceParts ? (
              <>
                <span className="pt-2 text-[11px] font-semibold text-muted-foreground uppercase">
                  {priceParts.currency}
                </span>
                <span className="text-4xl font-semibold tracking-tight tabular-nums">
                  {priceParts.amount}
                </span>
              </>
            ) : (
              <span className="text-4xl font-semibold tracking-tight tabular-nums">
                {formatAmount(quantity)}
              </span>
            )}
            <span className="pt-3 text-sm text-muted-foreground">/{t("month")}</span>
          </div>
        ) : (
          <div className="text-2xl font-semibold tracking-tight">{t("Set price in Stripe")}</div>
        )}

        <div className="space-y-2">
          <Slider
            aria-label={t("Monthly amount")}
            min={min}
            max={max}
            step={1}
            value={[quantity]}
            disabled={busy || status.isOnTeamPlan}
            onValueChange={(value) => {
              const next = Array.isArray(value) ? value[0] : value;
              if (typeof next === "number") setQuantity(next);
            }}
          />
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            <span>{formatAmount(min)}</span>
            <span>{formatAmount(max)}</span>
          </div>
        </div>

        <Button
          className="mt-auto h-auto min-h-12 w-full flex-col gap-1 py-3 font-medium"
          variant={isCurrentAmount ? "secondary" : "default"}
          disabled={isCurrentAmount || busy || isBlockedByCancel || status.isOnTeamPlan || !total}
          onClick={() => {
            if (canChange) {
              onChangePlanClick(plan, quantity);
            } else {
              onCheckout(plan.id as IndividualPlanId, quantity);
            }
          }}
        >
          {/* The button stacks its label and a note; the spinner sits left of the label. */}
          <span className="flex items-center gap-2">
            {busy && <Spinner className="size-4" />}
            {actionLabel}
          </span>
          {status.isCurrent && !isCurrentAmount && currentQuantity != null && (
            <span className="text-[11px] font-normal text-current/80">
              {quantity > currentQuantity ? t("Applies today") : t("Applies at your next renewal")}
            </span>
          )}
        </Button>
      </div>
      <PlanHighlights
        items={planCopy.highlights}
        className="border-t pt-6 @xl/plans:border-t-0 @xl/plans:border-l @xl/plans:pt-0 @xl/plans:pl-8"
      />
    </Card>
  );
}
