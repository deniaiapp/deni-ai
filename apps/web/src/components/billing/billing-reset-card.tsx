import { ChevronDown, Gift, RotateCcw } from "lucide-react";
import { useExtracted, useLocale } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { formatAppDate } from "@/lib/format-date";
import type { ResetCreditPlanTier } from "@/lib/reset-credits";
import { useTRPC } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@deniai/ui/components/collapsible";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@deniai/ui/components/field";
import { Input } from "@deniai/ui/components/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deniai/ui/components/select";
import { Spinner } from "@deniai/ui/components/spinner";
import { Separator } from "@deniai/ui/components/separator";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@deniai/ui/components/card";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

const resetTargetTypes = ["all", "plan", "user"] as const;
type ResetTargetType = (typeof resetTargetTypes)[number];
// Mirrors RESET_CREDIT_PLAN_TIERS; that module reads the database.
const planTiers = ["free", "go", "plus", "pro"] as const satisfies readonly ResetCreditPlanTier[];

export function BillingResetCard() {
  const trpc = useTRPC();
  const t = useExtracted();
  const locale = useLocale();
  const localizeError = useLocalizeError();
  const queryClient = useQueryClient();
  const [targetType, setTargetType] = useState<ResetTargetType>("all");
  const [planTier, setPlanTier] = useState<ResetCreditPlanTier>("plus");
  const [userIdentifier, setUserIdentifier] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [open, setOpen] = useState(true);

  const statusQuery = useQuery(
    trpc.resetCredits.status.queryOptions(undefined, {
      staleTime: 30_000,
    }),
  );

  const invalidateResetData = async () => {
    await Promise.all([
      queryClient.invalidateQueries(trpc.resetCredits.status.pathFilter()),
      queryClient.invalidateQueries(trpc.billing.usage.pathFilter()),
      queryClient.invalidateQueries(trpc.billing.status.pathFilter()),
      queryClient.invalidateQueries(trpc.billing.maxModeStatus.pathFilter()),
    ]);
  };

  const consumeResetCredit = useMutation(
    trpc.resetCredits.consume.mutationOptions({
      onSuccess: async ({ remaining }) => {
        toast.success(t("Usage reset."));
        await invalidateResetData();
        if (remaining === 0) {
          toast.info(t("You have used your last reset credit."));
        }
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  const grantResetCredits = useMutation(
    trpc.resetCredits.adminGrant.mutationOptions({
      onSuccess: async ({ grantedUsers, quantity: grantedQuantity }) => {
        toast.success(
          t("Granted {quantity} reset credits to {count} users.", {
            quantity: String(grantedQuantity),
            count: String(grantedUsers),
          }),
        );
        await invalidateResetData();
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  if (statusQuery.error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("Usage reset credits")}</CardTitle>
          <CardDescription className="text-destructive">
            {localizeError(statusQuery.error)}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (statusQuery.isLoading || !statusQuery.data) {
    return (
      <Card>
        <CardContent className="flex justify-center py-6">
          <Spinner />
        </CardContent>
      </Card>
    );
  }

  const status = statusQuery.data;
  const targetTypeLabels: Record<ResetTargetType, string> = {
    all: t("All users"),
    plan: t("Users on a plan"),
    user: t("Specific user"),
  };
  const planTierLabels: Record<ResetCreditPlanTier, string> = {
    free: t("Free plan"),
    go: t("Go plan"),
    plus: t("Plus plan"),
    pro: t("Pro plan"),
  };
  const isBusy = consumeResetCredit.isPending || grantResetCredits.isPending;

  const handleGrant = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedQuantity = Number.parseInt(quantity, 10);
    if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1 || parsedQuantity > 100) {
      toast.error(t("Enter a quantity from 1 to 100."));
      return;
    }

    if (targetType === "user" && !userIdentifier.trim()) {
      toast.error(t("Enter an email address or user ID."));
      return;
    }

    grantResetCredits.mutate({
      quantity: parsedQuantity,
      target:
        targetType === "all"
          ? { type: "all" }
          : targetType === "plan"
            ? { type: "plan", planTier }
            : { type: "user", identifier: userIdentifier.trim() },
    });
  };

  return (
    <Card>
      <Collapsible
        open={open}
        onOpenChange={setOpen}
        className="flex flex-col gap-(--card-spacing)"
      >
        <CardHeader className="gap-0!">
          <div className="flex items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <RotateCcw className="size-4" />
                {t("Usage reset credits")}
              </CardTitle>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {status.credits.length > 0 && (
                <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-700 tabular-nums dark:text-emerald-300">
                  {t("{count} available", { count: String(status.credits.length) })}
                </Badge>
              )}
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={open ? t("Hide reset credits") : t("Show reset credits")}
                  />
                }
              >
                <ChevronDown
                  className={cn("transition-transform duration-200", open && "rotate-180")}
                />
              </CollapsibleTrigger>
            </div>
          </div>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-6">
            {status.credits.length > 0 && !status.hasUsage && (
              <p className="text-sm text-muted-foreground">
                {t("You have no usage to reset right now.")}
              </p>
            )}
            {status.credits.length > 0 ? (
              <ul className="space-y-2">
                {status.credits.map((credit) => {
                  const using =
                    consumeResetCredit.isPending &&
                    consumeResetCredit.variables?.creditId === credit.id;
                  return (
                    <li
                      key={credit.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">{t("Full reset")}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("Expires {date}", {
                            date: formatAppDate(credit.expiresAt, locale, {
                              month: "numeric",
                              day: "numeric",
                            }),
                          })}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        className="shrink-0"
                        disabled={isBusy || !status.hasUsage}
                        onClick={() => consumeResetCredit.mutate({ creditId: credit.id })}
                      >
                        {using && <Spinner data-icon="inline-start" />}
                        {t("Use reset")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">
                {t("No resets available.")}
              </p>
            )}

            {status.isAdmin && (
              <>
                <Separator />
                <div className="space-y-4">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-medium">
                      <Gift className="size-4" />
                      {t("Admin reset credits")}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t("Grant reset credits to all users, a plan, or one specific user.")}
                    </p>
                  </div>

                  <form onSubmit={handleGrant}>
                    <FieldGroup className="gap-4">
                      {/* The count column grows to fit its label on one line ("1ユーザーあたりの回数"). */}
                      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,auto)]">
                        <Field>
                          <FieldLabel htmlFor="reset-target-type">{t("Recipients")}</FieldLabel>
                          <Select
                            value={targetType}
                            onValueChange={(value) => setTargetType(value as ResetTargetType)}
                          >
                            <SelectTrigger id="reset-target-type" className="w-full">
                              <SelectValue>{targetTypeLabels[targetType]}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                {resetTargetTypes.map((type) => (
                                  <SelectItem key={type} value={type}>
                                    {targetTypeLabels[type]}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="reset-credit-quantity" className="whitespace-nowrap">
                            {t("Credits per user")}
                          </FieldLabel>
                          <Input
                            id="reset-credit-quantity"
                            type="number"
                            min={1}
                            max={100}
                            value={quantity}
                            onChange={(event) => setQuantity(event.target.value)}
                          />
                        </Field>
                      </div>

                      {targetType === "plan" && (
                        <Field>
                          <FieldLabel htmlFor="reset-plan-tier">{t("Plan")}</FieldLabel>
                          <Select
                            value={planTier}
                            onValueChange={(value) => setPlanTier(value as ResetCreditPlanTier)}
                          >
                            <SelectTrigger id="reset-plan-tier" className="w-full">
                              <SelectValue>{planTierLabels[planTier]}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                {planTiers.map((tier) => (
                                  <SelectItem key={tier} value={tier}>
                                    {planTierLabels[tier]}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <FieldDescription>
                            {t(
                              "Paid plans include active subscriptions and their current grace period.",
                            )}
                          </FieldDescription>
                        </Field>
                      )}

                      {targetType === "user" && (
                        <Field>
                          <FieldLabel htmlFor="reset-user-identifier">
                            {t("User email or ID")}
                          </FieldLabel>
                          <Input
                            id="reset-user-identifier"
                            value={userIdentifier}
                            onChange={(event) => setUserIdentifier(event.target.value)}
                            placeholder={t("name@example.com or user ID")}
                            autoComplete="off"
                          />
                        </Field>
                      )}

                      <div className="flex justify-end">
                        <Button type="submit" disabled={isBusy}>
                          {grantResetCredits.isPending ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <Gift data-icon="inline-start" />
                          )}
                          {t("Grant reset credits")}
                        </Button>
                      </div>
                    </FieldGroup>
                  </form>
                </div>
              </>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
