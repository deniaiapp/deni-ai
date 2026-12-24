import type { ReactNode } from "react";
import type { OneState } from "@deniai/one/contract";
import { useExtracted } from "use-intl";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@deniai/ui/components/alert";
import { Button } from "@deniai/ui/components/button";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderDescription,
  PageHeaderHeading,
  PageHeaderTitle,
} from "@deniai/ui/components/page-header";
import { Spinner } from "@deniai/ui/components/spinner";
import { DocumentTitle } from "@/components/document-title";
import { oneUnavailableCode, useOneErrorText, useOneState } from "./one-api";
import { OneUnavailable } from "./one-unavailable";

/** The frame of a Deni One page other than the conversation: header, then sections. */
export function OnePage({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <DocumentTitle title={`${title} · Deni One`} />
      <div className="mx-auto flex w-full max-w-[52rem] flex-col px-4 py-6 md:py-8">
        <PageHeader>
          <PageHeaderHeading>
            <PageHeaderTitle>{title}</PageHeaderTitle>
            {description ? <PageHeaderDescription>{description}</PageHeaderDescription> : null}
          </PageHeaderHeading>
          {actions ? <PageHeaderActions>{actions}</PageHeaderActions> : null}
        </PageHeader>
        {children}
      </div>
    </>
  );
}

export function OneLoading() {
  const t = useExtracted();
  return (
    <div className="flex min-h-[40vh] flex-1 items-center justify-center">
      <Spinner className="size-5" aria-label={t("Loading")} />
    </div>
  );
}

/** A request of the page failed: what went wrong and a way to try again. */
export function OneLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  return (
    <div className="mx-auto w-full max-w-[46rem] px-4 py-8">
      <Alert variant="destructive">
        <AlertTitle>{t("Deni One could not be loaded")}</AlertTitle>
        <AlertDescription>{errorText(error)}</AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={onRetry}>
            {t("Try again")}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

/**
 * Every One page starts from `GET state` (it creates the agent): this renders the loading,
 * unavailable and failed cases and hands the state to the page.
 */
export function OneStateGate({ children }: { children: (state: OneState) => ReactNode }) {
  const state = useOneState();
  if (state.data) return <>{children(state.data)}</>;
  if (state.isPending) return <OneLoading />;
  const unavailable = oneUnavailableCode(state.error);
  if (unavailable) return <OneUnavailable code={unavailable} />;
  return <OneLoadError error={state.error} onRetry={() => void state.refetch()} />;
}
