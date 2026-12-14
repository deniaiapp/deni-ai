import {
  ArrowRight,
  CalendarClock,
  Code2,
  ShieldAlert,
  ShieldCheck,
  ScrollText,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRouteContext } from "@tanstack/react-router";
import { Link, usePathname } from "@/lib/navigation";
import { useExtracted, useLocale } from "use-intl";
import { startTransition, useEffect, useState, useSyncExternalStore } from "react";
import { getAppMode } from "@/lib/app-mode";
import { authClient } from "@/lib/auth-client";
import { formatAppDate } from "@/lib/format-date";
import { isCheckoutSettingsRoute } from "@/lib/settings-routes";
import { supportUrl } from "@/lib/support-url";
import { TWO_FACTOR_SETUP_PATH, type TwoFactorPolicy } from "@/lib/two-factor-policy";
import { cn } from "@/lib/utils";
import { AppHeader } from "@deniai/ui/components/app-header";
import { Button } from "@deniai/ui/components/button";
import { SidebarTrigger } from "@deniai/ui/components/sidebar";

// Bump when a new announcement must reappear for previously dismissed users.
const DISMISSED_KEY = "deni-announcements-2026-08-terms";
const DISMISSED_EVENT = "deni:announcements-dismissed";
const ANNOUNCEMENT_INTERVAL_MS = 8000;
// Last day Deni Run is available; shown on Run pages while Run is read-only.
const RUN_END_DATE = "2026-12-31T00:00:00Z";

type Announcement = {
  id: string;
  message: string;
  linkLabel: string;
  href: string;
  external: boolean;
  icon: LucideIcon;
  iconClassName: string;
};

function subscribeDismissed(onStoreChange: () => void) {
  const handleChange = () => onStoreChange();
  window.addEventListener("storage", handleChange);
  window.addEventListener(DISMISSED_EVENT, handleChange);
  return () => {
    window.removeEventListener("storage", handleChange);
    window.removeEventListener(DISMISSED_EVENT, handleChange);
  };
}

function getDismissedSnapshot() {
  return window.localStorage.getItem(DISMISSED_KEY) !== null;
}

function getServerDismissedSnapshot() {
  // Hide the promo banner until the client can read localStorage.
  return true;
}

function dismissTwoFactorBanner() {
  localStorage.setItem(DISMISSED_KEY, "1");
  window.dispatchEvent(new Event(DISMISSED_EVENT));
}

/**
 * The header bar of the app sheet: sidebar trigger plus one announcement.
 * Accounts in the two-factor grace period with a deadline see a pinned
 * reminder with the date (it cannot be dismissed); while Run is read-only, Run
 * pages show a pinned notice of the date it ends; everyone else sees the rotating
 * announcements, which can be dismissed.
 */
export function TwoFactorBanner({ twoFactor }: { twoFactor?: TwoFactorPolicy }) {
  const t = useExtracted();
  const locale = useLocale();
  const pathname = usePathname();
  const session = authClient.useSession();
  const runReadOnly = useRouteContext({
    from: "/_app",
    select: (context) => context.authState.runReadOnly,
  });
  const dismissed = useSyncExternalStore(
    subscribeDismissed,
    getDismissedSnapshot,
    getServerDismissedSnapshot,
  );
  const [announcementIndex, setAnnouncementIndex] = useState(0);
  // The first announcement appears as is; only a rotation animates in.
  const [rotated, setRotated] = useState(false);
  const twoFactorEnabled = Boolean(session.data?.user?.twoFactorEnabled);
  const graceDeadline =
    twoFactor?.status === "grace" && twoFactor.deadline && !twoFactorEnabled
      ? formatAppDate(twoFactor.deadline, locale)
      : null;
  const runEndDate =
    graceDeadline === null && runReadOnly && getAppMode(pathname) === "run"
      ? formatAppDate(RUN_END_DATE, locale, { year: "numeric", month: "long", day: "numeric" })
      : null;
  const pinned = graceDeadline !== null || runEndDate !== null;
  const visible = pinned || !dismissed;

  const announcements: Announcement[] = runEndDate
    ? [
        {
          id: "run-shutdown",
          message: t(
            "Deni Run is now read-only and ends on {date}. Save any conversations you need before then.",
            { date: runEndDate },
          ),
          linkLabel: t("Learn more"),
          href: supportUrl(locale, "/run/get-started"),
          external: true,
          icon: CalendarClock,
          iconClassName: "text-foreground",
        },
      ]
    : graceDeadline
      ? [
          {
            id: "two-factor-required",
            message: t("Two-factor authentication is required for your account from {date}", {
              date: graceDeadline,
            }),
            linkLabel: t("Set up now"),
            href: TWO_FACTOR_SETUP_PATH,
            external: false,
            icon: ShieldAlert,
            iconClassName: "text-foreground",
          },
        ]
      : [
          {
            id: "flixa",
            message: t("Flixa - A low-cost, high-performance coding agent"),
            linkLabel: t("Download"),
            href: "/flixa",
            external: false,
            icon: Code2,
            iconClassName: "text-primary",
          },
          {
            id: "changelog",
            message: t("Updates - Check out the latest changes"),
            linkLabel: t("Read"),
            href: "/changelog",
            external: true,
            icon: ScrollText,
            iconClassName: "text-primary",
          },
          ...(!twoFactorEnabled
            ? [
                {
                  id: "two-factor",
                  message: t("2FA - Enhance your security with two-factor authentication"),
                  linkLabel: t("Setup"),
                  href: "/account/security",
                  external: false,
                  icon: ShieldCheck,
                  iconClassName: "text-success",
                },
              ]
            : []),
        ];

  useEffect(() => {
    if (!visible || announcements.length <= 1) return;

    const shuffleAnnouncement = () => {
      startTransition(() => {
        setRotated(true);
        setAnnouncementIndex((currentIndex) => {
          const count = announcements.length;
          const fromIndex = currentIndex < count ? currentIndex : 0;
          let nextIndex = Math.floor(Math.random() * count);
          if (nextIndex === fromIndex) {
            nextIndex = (nextIndex + 1) % count;
          }
          return nextIndex;
        });
      });
    };

    const intervalId = window.setInterval(shuffleAnnouncement, ANNOUNCEMENT_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [visible, announcements.length]);

  if (isCheckoutSettingsRoute(pathname) || !visible) {
    return (
      <AppHeader>
        <SidebarTrigger className="-ml-1" />
      </AppHeader>
    );
  }

  const visibleAnnouncementIndex = announcementIndex < announcements.length ? announcementIndex : 0;
  const announcement = announcements[visibleAnnouncementIndex] ?? announcements[0];
  const AnnouncementIcon = announcement.icon;

  return (
    <AppHeader
      className={cn(
        "text-sm",
        pinned && "border-highlight/60 bg-secondary/50 dark:bg-highlight/10",
      )}
    >
      <SidebarTrigger className="-ml-1" />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
        <div className="relative h-6 min-w-0 flex-1" aria-live="polite" aria-atomic="true">
          {/* A CSS animation on a keyed element: the app shell does not need an animation library. */}
          <div
            key={announcement.id}
            className={cn(
              "absolute inset-0 flex min-w-0 items-center gap-2",
              rotated && "animate-announcement-in",
            )}
          >
            <AnnouncementIcon
              aria-hidden="true"
              className={cn("size-4 shrink-0", announcement.iconClassName)}
            />
            <span
              className={cn(
                "min-w-0 truncate",
                pinned ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              {announcement.message}
            </span>
            <Link
              href={announcement.href}
              target={announcement.external ? "_blank" : undefined}
              rel={announcement.external ? "noreferrer" : undefined}
              className="group inline-flex shrink-0 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              {announcement.linkLabel}
              <ArrowRight className="size-3 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>
        {pinned ? null : (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0"
            onClick={dismissTwoFactorBanner}
            aria-label={t("Dismiss")}
          >
            <X />
          </Button>
        )}
      </div>
    </AppHeader>
  );
}
