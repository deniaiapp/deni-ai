import type { ReactNode } from "react";
import {
  Activity as ActivityIcon,
  ArrowLeft as ArrowLeftIcon,
  CalendarClock as CalendarClockIcon,
  MessageSquare as MessageSquareIcon,
  Plug as PlugIcon,
  Settings as SettingsIcon,
  type LucideIcon,
} from "lucide-react";
import { useExtracted } from "use-intl";
import { isActiveOneTask } from "@deniai/one/contract";
import { AppHeader, AppHeaderActions } from "@deniai/ui/components/app-header";
import { Button } from "@deniai/ui/components/button";
import { Link, usePathname } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { useOneState } from "./one-api";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  /** A count, or `true` for a dot; `badgeLabel` says what it means to a screen reader. */
  badge?: number | boolean;
  badgeLabel?: string;
};

/**
 * The frame of Deni One (`/one/*`): its own header bar and navigation, with no chat
 * sidebar. One is a separate product inside the Deni AI app; the only way across is the
 * link back to chat.
 */
export function OneShell({ children }: { children: ReactNode }) {
  const t = useExtracted();
  const pathname = usePathname();
  // Also keeps the unread dot current on pages that do not poll themselves.
  const state = useOneState({ refetchInterval: 60_000 });
  const running = state.data?.tasks.filter((task) => isActiveOneTask(task.status)).length ?? 0;
  const items: NavItem[] = [
    {
      href: "/one",
      label: t("Conversation"),
      icon: MessageSquareIcon,
      exact: true,
      badge: Boolean(state.data?.unread) && pathname !== "/one",
      badgeLabel: t("New messages"),
    },
    {
      href: "/one/activity",
      label: t("Activity"),
      icon: ActivityIcon,
      badge: running,
      badgeLabel: t("{count, plural, one {# task running} other {# tasks running}}", {
        count: running,
      }),
    },
    { href: "/one/schedules", label: t("Schedules"), icon: CalendarClockIcon },
    { href: "/one/apps", label: t("Apps"), icon: PlugIcon },
    { href: "/one/settings", label: t("Settings"), icon: SettingsIcon },
  ];
  const active = (item: NavItem) =>
    item.exact
      ? pathname === item.href || pathname === `${item.href}/`
      : pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <div className="flex h-svh min-w-0 flex-col bg-background">
      <AppHeader className="gap-2 sm:gap-3">
        <Link
          href="/one"
          className="shrink-0 rounded-button px-1 text-sm font-semibold tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          Deni One
        </Link>
        <nav
          aria-label={t("Deni One")}
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto p-1 [scrollbar-width:none]"
        >
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active(item) ? "page" : undefined}
              className={cn(
                "relative flex h-8 shrink-0 items-center gap-1.5 rounded-button px-2.5 text-sm text-muted-foreground transition-colors outline-none",
                "hover:bg-secondary hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                active(item) && "bg-secondary font-medium text-foreground",
              )}
            >
              <item.icon className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{item.label}</span>
              {item.badge === true ? (
                <span className="size-2 rounded-full bg-primary ring-2 ring-background">
                  <span className="sr-only">{item.badgeLabel}</span>
                </span>
              ) : typeof item.badge === "number" && item.badge > 0 ? (
                <span className="min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground tabular-nums">
                  <span aria-hidden="true">{item.badge > 99 ? "99+" : item.badge}</span>
                  <span className="sr-only">{item.badgeLabel}</span>
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <AppHeaderActions>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            render={<Link href="/chat" />}
            nativeButton={false}
          >
            <ArrowLeftIcon aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t("Deni AI chat")}</span>
          </Button>
        </AppHeaderActions>
      </AppHeader>
      <main id="main-content" className="flex min-h-0 flex-1 flex-col overflow-auto">
        {children}
      </main>
    </div>
  );
}
