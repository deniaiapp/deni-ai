import { useMutation } from "@tanstack/react-query";
import {
  AlertCircleIcon,
  Ban as BanIcon,
  CheckIcon,
  Clock as ClockIcon,
  Loader2Icon,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import { isActiveOneTask, type OneTask, type OneTaskStatus } from "@deniai/one/contract";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import {
  PageSection,
  PageSectionContent,
  PageSectionDescription,
  PageSectionHeader,
  PageSectionTitle,
} from "@deniai/ui/components/page-section";
import { Link } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { oneFetch, oneKeys, useOneCache, useOneErrorText, useOneTasks } from "./one-api";
import { OneLoadError, OneLoading, OnePage, OneStateGate } from "./one-page";

function useTaskStatus() {
  const t = useExtracted();
  return (
    status: OneTaskStatus,
  ): { label: string; icon: LucideIcon; variant: "default" | "secondary" | "destructive" } => {
    switch (status) {
      case "queued":
        return { label: t("Waiting to start"), icon: ClockIcon, variant: "secondary" };
      case "running":
        return { label: t("Running"), icon: Loader2Icon, variant: "default" };
      case "completed":
        return { label: t("Done"), icon: CheckIcon, variant: "secondary" };
      case "failed":
        return { label: t("Failed"), icon: AlertCircleIcon, variant: "destructive" };
      case "cancelled":
        return { label: t("Cancelled"), icon: BanIcon, variant: "secondary" };
      case "interrupted":
        return { label: t("Interrupted"), icon: AlertCircleIcon, variant: "destructive" };
    }
  };
}

function TaskItem({
  task,
  onCancel,
  cancelling,
}: {
  task: OneTask;
  onCancel?: () => void;
  cancelling?: boolean;
}) {
  const t = useExtracted();
  const format = useFormatter();
  const status = useTaskStatus()(task.status);
  const time = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" });
  const times = task.finishedAt
    ? task.startedAt
      ? t("Started {start} · ended {end}", {
          start: time(task.startedAt),
          end: time(task.finishedAt),
        })
      : t("Ended {end}", { end: time(task.finishedAt) })
    : task.startedAt
      ? t("Started {start}", { start: time(task.startedAt) })
      : t("Queued {time}", { time: time(task.createdAt) });
  return (
    <li className="flex min-w-0 items-start gap-3 border-t py-3 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 text-sm font-medium break-words">{task.title}</span>
          <Badge variant={status.variant}>
            <status.icon
              className={cn(task.status === "running" && "motion-safe:animate-spin")}
              aria-hidden="true"
            />
            {status.label}
          </Badge>
        </div>
        {task.error ? (
          <p className="text-sm break-words text-destructive">{task.error}</p>
        ) : task.result ? (
          <p className="text-sm break-words text-muted-foreground">{task.result}</p>
        ) : null}
        <p className="text-xs text-muted-foreground tabular-nums">{times}</p>
      </div>
      {onCancel ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={cancelling}
          onClick={onCancel}
          aria-label={t("Cancel {title}", { title: task.title })}
        >
          {t("Cancel")}
        </Button>
      ) : null}
    </li>
  );
}

function ActivityContent() {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const tasks = useOneTasks();
  const cancel = useMutation({
    mutationFn: (id: string) =>
      oneFetch<{ task: OneTask }>(`tasks/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
    onSuccess: ({ task }) => {
      cache.setTasks((current) => current.map((item) => (item.id === task.id ? task : item)));
      void cache.invalidate(oneKeys.state);
    },
    onError: (error) => toast.error(errorText(error)),
  });
  if (tasks.isPending) return <OneLoading />;
  if (!tasks.data) return <OneLoadError error={tasks.error} onRetry={() => void tasks.refetch()} />;
  const active = tasks.data.filter((task) => isActiveOneTask(task.status));
  const history = tasks.data.filter((task) => !isActiveOneTask(task.status));
  return (
    <>
      <PageSection>
        <PageSectionHeader>
          <PageSectionTitle>{t("Running now")}</PageSectionTitle>
          <PageSectionDescription>
            {t("Work One is doing on its own at the moment.")}
          </PageSectionDescription>
        </PageSectionHeader>
        <PageSectionContent>
          <div role="status">
            {active.length ? (
              <ul className="flex flex-col">
                {active.map((task) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    cancelling={cancel.isPending && cancel.variables === task.id}
                    onCancel={() => cancel.mutate(task.id)}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("Nothing is running.")}</p>
            )}
          </div>
        </PageSectionContent>
      </PageSection>
      <PageSection>
        <PageSectionHeader>
          <PageSectionTitle>{t("History")}</PageSectionTitle>
          <PageSectionDescription>
            {t("Recent background runs. What One found is in the conversation.")}
          </PageSectionDescription>
        </PageSectionHeader>
        <PageSectionContent>
          {history.length ? (
            <ul className="flex flex-col">
              {history.map((task) => (
                <TaskItem key={task.id} task={task} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("No background runs yet.")}{" "}
              <Link
                href="/one/schedules"
                className="rounded-sm font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {t("Set up a schedule")}
              </Link>
            </p>
          )}
        </PageSectionContent>
      </PageSection>
    </>
  );
}

/** `/one/activity`: what One is doing in the background and what it did. */
export function OneActivityPage() {
  const t = useExtracted();
  return (
    <OneStateGate>
      {() => (
        <OnePage
          title={t("Activity")}
          description={t("Background work started by your schedules.")}
        >
          <ActivityContent />
        </OnePage>
      )}
    </OneStateGate>
  );
}
