import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Pencil as PencilIcon, Play as PlayIcon, Plus as PlusIcon, Sunrise } from "lucide-react";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import type { OneSchedule, OneState, OneTask } from "@deniai/one/contract";
import { Button } from "@deniai/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@deniai/ui/components/empty";
import { Switch } from "@deniai/ui/components/switch";
import { oneFetch, oneKeys, useOneCache, useOneErrorText } from "./one-api";
import { OneConfirmButton } from "./one-confirm";
import { OnePage, OneStateGate } from "./one-page";
import { OneScheduleDialog, useCronText, type ScheduleDraft } from "./one-schedule-form";

function ScheduleItem({
  schedule,
  onEdit,
  onChanged,
}: {
  schedule: OneSchedule;
  onEdit: () => void;
  onChanged: (schedules: (current: OneSchedule[]) => OneSchedule[]) => void;
}) {
  const t = useExtracted();
  const format = useFormatter();
  const cronText = useCronText();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const path = `schedules/${encodeURIComponent(schedule.id)}`;
  const onError = (error: unknown) => toast.error(errorText(error));
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      oneFetch<{ schedule: OneSchedule }>(path, { method: "PATCH", body: { enabled } }),
    onSuccess: (result) =>
      onChanged((current) =>
        current.map((item) => (item.id === schedule.id ? result.schedule : item)),
      ),
    onError,
  });
  const run = useMutation({
    mutationFn: () => oneFetch<{ task: OneTask }>(`${path}/run`, { method: "POST" }),
    onSuccess: () => {
      toast.success(t("Started. The result will appear in the conversation."));
      void cache.invalidate(oneKeys.tasks);
      void cache.invalidate(oneKeys.state);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => oneFetch<{ ok: true }>(path, { method: "DELETE" }),
    onSuccess: () => onChanged((current) => current.filter((item) => item.id !== schedule.id)),
    onError,
  });
  const enabled = toggle.isPending ? Boolean(toggle.variables) : schedule.enabled;
  return (
    <li className="flex min-w-0 flex-col gap-3 border-t py-4 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-sm font-medium break-words">{schedule.name}</h2>
          <p className="text-sm text-muted-foreground">
            {cronText(schedule.cron)} · {schedule.timezone}
          </p>
        </div>
        <Switch
          checked={enabled}
          disabled={toggle.isPending}
          aria-label={t("Turn {name} on or off", { name: schedule.name })}
          onCheckedChange={(checked) => toggle.mutate(Boolean(checked))}
        />
      </div>
      <p className="line-clamp-3 text-sm whitespace-pre-wrap text-muted-foreground">
        {schedule.instructions}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {!enabled
          ? t("Turned off")
          : schedule.nextRunAt
            ? t("Next run: {time}", {
                time: format.dateTime(new Date(schedule.nextRunAt), {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })
            : t("No run is planned")}
        {schedule.lastRunAt
          ? ` · ${t("Last run: {time}", {
              time: format.dateTime(new Date(schedule.lastRunAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}`
          : null}
      </p>
      {schedule.lastError ? (
        <p className="text-sm break-words text-destructive">
          {t("Last run failed: {error}", { error: schedule.lastError })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={run.isPending}
          onClick={() => run.mutate()}
        >
          <PlayIcon aria-hidden="true" />
          {t("Run now")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
          <PencilIcon aria-hidden="true" />
          {t("Edit")}
        </Button>
        <OneConfirmButton
          variant="ghost"
          size="sm"
          disabled={remove.isPending}
          title={t("Delete this schedule?")}
          description={t("One stops running “{name}”. Messages it already wrote stay.", {
            name: schedule.name,
          })}
          confirmLabel={t("Delete")}
          onConfirm={() => remove.mutate()}
        >
          {t("Delete")}
        </OneConfirmButton>
      </div>
    </li>
  );
}

function SchedulesContent({ state }: { state: OneState }) {
  const t = useExtracted();
  const cache = useOneCache();
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const blank: ScheduleDraft = {
    name: "",
    instructions: "",
    cron: "0 8 * * *",
    timezone: state.timezone,
  };
  const briefing: ScheduleDraft = {
    name: t("Morning briefing"),
    instructions: t(
      "Brief me on today: what is on my calendar, the weather where I am, the three news stories I should know about, and anything waiting for my reply. Keep it short.",
    ),
    cron: "0 8 * * *",
    timezone: state.timezone,
  };
  const setSchedules = (update: (current: OneSchedule[]) => OneSchedule[]) => {
    cache.patchState({ schedules: update(state.schedules) });
    void cache.invalidate(oneKeys.state);
  };
  return (
    <OnePage
      title={t("Schedules")}
      description={t(
        "Things One does on its own at set times. Results arrive in the conversation.",
      )}
      actions={
        <Button onClick={() => setDraft(blank)}>
          <PlusIcon aria-hidden="true" />
          {t("New schedule")}
        </Button>
      }
    >
      {state.schedules.length ? (
        <ul className="flex flex-col">
          {state.schedules.map((schedule) => (
            <ScheduleItem
              key={schedule.id}
              schedule={schedule}
              onChanged={setSchedules}
              onEdit={() =>
                setDraft({
                  id: schedule.id,
                  name: schedule.name,
                  instructions: schedule.instructions,
                  cron: schedule.cron,
                  timezone: schedule.timezone,
                })
              }
            />
          ))}
        </ul>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sunrise aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("Start with a morning briefing")}</EmptyTitle>
            <EmptyDescription>
              {t(
                "Every day at 8:00, One looks at your calendar, the weather and the news and writes you a short summary. You can change the time and the wording.",
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setDraft(briefing)}>{t("Set up the morning briefing")}</Button>
          </EmptyContent>
        </Empty>
      )}
      {draft ? (
        <OneScheduleDialog
          // A new draft is a new form.
          key={draft.id ?? draft.name}
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={(schedule) => {
            setSchedules((current) =>
              current.some((item) => item.id === schedule.id)
                ? current.map((item) => (item.id === schedule.id ? schedule : item))
                : [...current, schedule],
            );
            setDraft(null);
          }}
        />
      ) : null}
    </OnePage>
  );
}

/** `/one/schedules`: what One runs on its own, and when. */
export function OneSchedulesPage() {
  return <OneStateGate>{(state) => <SchedulesContent state={state} />}</OneStateGate>;
}
