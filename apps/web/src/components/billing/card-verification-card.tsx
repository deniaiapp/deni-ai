import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import type { Appearance } from "@stripe/stripe-js";
import { CreditCard, ShieldCheck } from "lucide-react";
import { useTheme } from "next-themes";
import { useExtracted } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { stripeJsPromise } from "@/lib/stripe-js";
import { useTRPC } from "@/lib/trpc/react";

import { runWithLoading } from "@/lib/run-with-loading";
import { USAGE_POOL_USD, VERIFIED_FREE_POOL_USD } from "@deniai/billing";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@deniai/ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@deniai/ui/components/dialog";
import { Spinner } from "@deniai/ui/components/spinner";
import { useQueryClient, useMutation } from "@tanstack/react-query";

type Props = {
  isFreeTier: boolean;
  hasVerifiedPaymentMethod: boolean;
  /** The Free allowance is reduced until a payment method is verified. */
  signupLimited?: boolean;
};

export function CardVerificationCard({
  isFreeTier,
  hasVerifiedPaymentMethod,
  signupLimited = false,
}: Props) {
  const t = useExtracted();
  const [dialogOpen, setDialogOpen] = useState(false);
  // How much a verified card raises the Free pool, as a ratio rather than units.
  const verifiedMultiplier = String(
    Math.round((VERIFIED_FREE_POOL_USD / USAGE_POOL_USD.free) * 10) / 10,
  );

  // Only show this card for free-tier users; paid users manage cards via the
  // Stripe portal.
  if (!isFreeTier) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CreditCard className="size-4 text-muted-foreground" />
              <CardTitle className="text-sm font-medium">
                {t("Verify a card to unlock more models and more usage")}
              </CardTitle>
              {hasVerifiedPaymentMethod && (
                <Badge variant="secondary" className="gap-1">
                  <ShieldCheck className="size-3" />
                  {t("Verified")}
                </Badge>
              )}
            </div>
            <CardDescription>
              {hasVerifiedPaymentMethod
                ? t(
                    "More models are unlocked and your monthly usage is {multiplier}× the standard Free allowance. We will not charge this card.",
                    { multiplier: verifiedMultiplier },
                  )
                : t(
                    "Verify a card to unlock more models and get {multiplier}× the monthly usage.",
                    {
                      multiplier: verifiedMultiplier,
                    },
                  )}
              {signupLimited && !hasVerifiedPaymentMethod && (
                <span className="mt-2 block font-medium text-foreground">
                  {t("Your free allowance is currently limited. Adding a card lifts the limit.")}
                </span>
              )}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <CardActions
          hasVerifiedPaymentMethod={hasVerifiedPaymentMethod}
          dialogOpen={dialogOpen}
          setDialogOpen={setDialogOpen}
        />
      </CardContent>
    </Card>
  );
}

function CardActions({
  hasVerifiedPaymentMethod,
  dialogOpen,
  setDialogOpen,
}: {
  hasVerifiedPaymentMethod: boolean;
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
}) {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const queryClient = useQueryClient();
  const removeCard = useMutation(
    trpc.billing.removeVerifiedCard.mutationOptions({
      onSuccess: async () => {
        toast.success(t("Card removed."));
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
      },
      onError: (error) => toast.error(localizeError(error)),
    }),
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant={hasVerifiedPaymentMethod ? "outline" : "default"}
        size="sm"
        onClick={() => setDialogOpen(true)}
      >
        {hasVerifiedPaymentMethod ? t("Replace card") : t("Add card")}
      </Button>
      {hasVerifiedPaymentMethod && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => removeCard.mutate()}
          disabled={removeCard.isPending}
        >
          {removeCard.isPending ? <Spinner className="size-3" /> : t("Remove card")}
        </Button>
      )}
      <CardSetupDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}

function CardSetupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useExtracted();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Add card")}</DialogTitle>
          <DialogDescription>
            {t(
              "We place a temporary $1 authorization and release it immediately. Your card is never actually charged.",
            )}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while the dialog is open, so its SetupIntent fetch state
            is naturally reset (via unmount/remount) instead of being cleared by
            an effect that runs on every `open` change. */}
        {open && <CardSetupIntentLoader onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function CardSetupIntentLoader({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const { resolvedTheme } = useTheme();
  const createIntent = useMutation(trpc.billing.createCardSetupIntent.mutationOptions());
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    createIntent
      .mutateAsync()
      .then((data) => {
        if (cancelled) return;
        setClientSecret(data.clientSecret);
        setPaymentIntentId(data.paymentIntentId);
      })
      .catch((err) => {
        toast.error(localizeError(err, t("Failed to start card verification.")));
        onOpenChange(false);
      });
    return () => {
      cancelled = true;
    };
    // This component is only mounted while the dialog is open, so a fresh
    // SetupIntent is fetched once per mount; createIntent is stable for the
    // component's lifetime and adding it would re-trigger the fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const appearance: Appearance = {
    theme: resolvedTheme === "dark" ? "night" : "stripe",
  };

  if (!stripeJsPromise) {
    console.error("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not configured.");
    return (
      <p className="py-10 text-center text-sm text-destructive">
        {t("Card verification is unavailable right now.")}
      </p>
    );
  }

  if (!(clientSecret && paymentIntentId)) {
    return (
      <div className="flex items-center justify-center py-10">
        <Spinner />
      </div>
    );
  }

  return (
    <Elements stripe={stripeJsPromise} options={{ clientSecret, appearance }} key={clientSecret}>
      <CardSetupForm paymentIntentId={paymentIntentId} onDone={() => onOpenChange(false)} />
    </Elements>
  );
}

function CardSetupForm({
  paymentIntentId,
  onDone,
}: {
  paymentIntentId: string;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const stripe = useStripe();
  const elements = useElements();
  const queryClient = useQueryClient();
  const confirmSetup = useMutation(trpc.billing.confirmCardSetup.mutationOptions());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setError(null);

    await runWithLoading(setSubmitting, async () => {
      try {
        const result = await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: window.location.href },
          redirect: "if_required",
        });

        if (result.error) {
          setError(result.error.message ?? t("Card verification failed."));
          return;
        }

        const data = await confirmSetup.mutateAsync({ paymentIntentId });
        toast.success(
          data.funding === "prepaid"
            ? t("Card verified (prepaid).")
            : t("Card verified. Free tier boosted."),
        );
        await queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
        await queryClient.invalidateQueries(trpc.billing.status.pathFilter());
        onDone();
      } catch (err) {
        setError(localizeError(err, t("Failed to confirm card.")));
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PaymentElement options={{ layout: "tabs" }} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="submit" disabled={!stripe || submitting} size="sm">
          {submitting ? <Spinner className="size-3" /> : t("Verify card")}
        </Button>
      </DialogFooter>
    </form>
  );
}
