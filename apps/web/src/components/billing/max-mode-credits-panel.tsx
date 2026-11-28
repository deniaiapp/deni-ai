import { CalendarCheck } from "lucide-react";
import { useExtracted, useLocale } from "use-intl";
import { formatAppDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";

type DateLike = Date | string;

export type MaxModeCreditSummaryData = {
  balanceCredits: number;
  usedCreditsThisMonth: number;
  nextExpiry: { credits: number; expiresAt: DateLike } | null;
  lots: {
    id: string;
    source: string;
    grantedCredits: number;
    remainingCredits: number;
    expiresAt: DateLike;
    createdAt: DateLike;
    expired: boolean;
  }[];
};

/** Whether the owner still has unexpired Max Mode credits: the only case Max Mode is shown in. */
export function hasMaxModeCredits(credits: { balanceCredits: number } | null | undefined) {
  return (credits?.balanceCredits ?? 0) > 0;
}

function useFormatCredits() {
  const locale = useLocale();
  // One credit is $1 of usage, so balances read as dollar amounts.
  return (credits: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(credits);
}

/**
 * The credits an owner has left. Max Mode credits are no longer sold, so there is
 * nothing to buy here: the balance, when it expires and what was bought.
 */
export function MaxModeCreditsPanel({
  credits,
}: {
  credits: MaxModeCreditSummaryData | null | undefined;
}) {
  const t = useExtracted();
  const locale = useLocale();
  const formatCredits = useFormatCredits();
  const formatDate = (value: DateLike) =>
    formatAppDate(value, locale, { year: "numeric", month: "short", day: "numeric" });
  const recentLots = credits?.lots.slice(0, 5) ?? [];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <div className="text-sm text-muted-foreground">{t("Credit balance")}</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {formatCredits(credits?.balanceCredits ?? 0)}
          </div>
          {credits?.nextExpiry && (
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarCheck className="size-3" />
              {t("{amount} expires on {date}", {
                amount: formatCredits(credits.nextExpiry.credits),
                date: formatDate(credits.nextExpiry.expiresAt),
              })}
            </p>
          )}
        </div>
        <div className="rounded-xl border border-border p-4">
          <div className="text-sm text-muted-foreground">{t("Used this month")}</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {formatCredits(credits?.usedCreditsThisMonth ?? 0)}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("1 credit = $1 of usage past your plan's monthly pool")}
          </p>
        </div>
      </div>

      {recentLots.length > 0 && (
        <div className="space-y-2 rounded-xl border border-border p-4">
          <div className="text-sm font-medium">{t("Recent purchases")}</div>
          <ul className="space-y-1.5">
            {recentLots.map((lot) => (
              <li
                key={lot.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 text-xs",
                  lot.expired && "text-muted-foreground line-through",
                )}
              >
                <span>
                  {lot.source === "auto_top_up" ? t("Auto top-up") : t("Purchase")} ·{" "}
                  {formatCredits(lot.grantedCredits)} · {formatDate(lot.createdAt)}
                </span>
                <span className="text-muted-foreground">
                  {t("{remaining} left · expires {date}", {
                    remaining: formatCredits(lot.remainingCredits),
                    date: formatDate(lot.expiresAt),
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
