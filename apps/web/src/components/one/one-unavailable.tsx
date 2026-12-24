import { Bot as BotIcon } from "lucide-react";
import { useExtracted } from "use-intl";
import { Button } from "@deniai/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@deniai/ui/components/empty";
import { Link } from "@/lib/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import type { OneUnavailableCode } from "./one-api";

/** Shown instead of a page when this account or this server cannot use Deni One. */
export function OneUnavailable({ code }: { code: OneUnavailableCode }) {
  const t = useExtracted();
  const copy: Record<OneUnavailableCode, { title: string; description: string }> = {
    unauthorized: {
      title: t("Sign in to use Deni One"),
      description: t("Your session has ended. Sign in again to pick up where you left off."),
    },
    guest_account: {
      title: t("Deni One needs an account"),
      description: t(
        "One remembers things and works for you while you are away, so it is not available to guest accounts. Create an account to get your own.",
      ),
    },
    one_disabled: {
      title: t("Deni One is turned off"),
      description: t("Deni One is not available on this server right now."),
    },
    one_unconfigured: {
      title: t("Deni One is not set up yet"),
      description: t(
        "This server has not finished setting up Deni One. Ask the administrator, or come back later.",
      ),
    },
  };
  const { title, description } = copy[code];
  return (
    <Empty className="min-h-[60vh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BotIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>
          <h1>{title}</h1>
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        {code === "unauthorized" ? (
          <Button render={<Link href={signInPath("/one")} />} nativeButton={false}>
            {t("Sign in")}
          </Button>
        ) : null}
        {code === "guest_account" ? (
          <Button render={<Link href="/auth/sign-up" />} nativeButton={false}>
            {t("Create an account")}
          </Button>
        ) : null}
        <Button variant="outline" render={<Link href="/chat" />} nativeButton={false}>
          {t("Back to Deni AI chat")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
