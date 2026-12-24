import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import type { OneSchedule, OneScheduleInput } from "@deniai/one/contract";
import { Button } from "@deniai/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@deniai/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@deniai/ui/components/field";
import { Input } from "@deniai/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deniai/ui/components/select";
import { Textarea } from "@deniai/ui/components/textarea";
import { oneFetch, useOneErrorText } from "./one-api";
import {
  CRON_PLAN_KINDS,
  cronFromDraft,
  draftFromCron,
  parseCron,
  type CronDraft,
  type CronPlanKind,
} from "./one-cron";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Weekday names and times of day in the reader's locale, independent of any time zone. */
function useCronFormat() {
  const format = useFormatter();
  return {
    // 1 January 2023 was a Sunday.
    weekday: (weekday: number) =>
      format.dateTime(new Date(Date.UTC(2023, 0, 1 + weekday)), {
        weekday: "long",
        timeZone: "UTC",
      }),
    time: (hour: number, minute: number) =>
      format.dateTime(new Date(Date.UTC(2023, 0, 1, hour, minute)), {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC",
      }),
  };
}

/** A cron expression in words; a custom one is shown as it is. */
export function useCronText() {
  const t = useExtracted();
  const format = useCronFormat();
  return (cron: string): string => {
    const plan = parseCron(cron);
    if (plan.kind === "custom") return t("Custom: {cron}", { cron: plan.cron });
    const time = format.time(plan.hour, plan.minute);
    switch (plan.kind) {
      case "daily":
        return t("Every day at {time}", { time });
      case "weekdays":
        return t("Monday to Friday at {time}", { time });
      case "weekly":
        return t("Every {weekday} at {time}", { weekday: format.weekday(plan.weekday), time });
      case "monthly":
        return t("On day {day} of every month at {time}", { day: String(plan.day), time });
    }
  };
}

export type ScheduleDraft = {
  /** Set when an existing schedule is being edited. */
  id?: string;
  name: string;
  instructions: string;
  cron: string;
  timezone: string;
};

/** Create or edit a schedule: what One should do, and when. */
export function OneScheduleDialog({
  draft,
  onClose,
  onSaved,
}: {
  draft: ScheduleDraft;
  onClose: () => void;
  onSaved: (schedule: OneSchedule) => void;
}) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const cronFormat = useCronFormat();
  const cronText = useCronText();
  const [name, setName] = useState(draft.name);
  const [instructions, setInstructions] = useState(draft.instructions);
  const [timezone, setTimezone] = useState(draft.timezone);
  const [when, setWhen] = useState<CronDraft>(() => draftFromCron(draft.cron));
  const [error, setError] = useState<string | null>(null);
  const cron = cronFromDraft(when);
  const editing = draft.id !== undefined;

  const kindLabels: Record<CronPlanKind, string> = {
    daily: t("Every day"),
    weekdays: t("Monday to Friday"),
    weekly: t("Every week"),
    monthly: t("Every month"),
    custom: t("Custom (cron)"),
  };

  const save = useMutation({
    mutationFn: (input: OneScheduleInput) =>
      draft.id === undefined
        ? oneFetch<{ schedule: OneSchedule }>("schedules", { body: input })
        : oneFetch<{ schedule: OneSchedule }>(`schedules/${encodeURIComponent(draft.id)}`, {
            method: "PATCH",
            body: input,
          }),
    onSuccess: ({ schedule }) => {
      toast.success(editing ? t("Schedule saved.") : t("Schedule created."));
      onSaved(schedule);
    },
    onError: (caught) => setError(errorText(caught)),
  });

  const complete = name.trim() !== "" && instructions.trim() !== "" && cron !== null;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? t("Edit schedule") : t("New schedule")}</DialogTitle>
          <DialogDescription>
            {t(
              "One does this on its own at the times you choose and writes the result in the conversation.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!complete || cron === null) return;
            setError(null);
            save.mutate({
              name: name.trim(),
              instructions: instructions.trim(),
              cron,
              timezone: timezone.trim() || undefined,
            });
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="one-schedule-name">{t("Name")}</FieldLabel>
              <Input
                id="one-schedule-name"
                value={name}
                maxLength={120}
                required
                placeholder={t("Morning briefing")}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="one-schedule-instructions">{t("What One should do")}</FieldLabel>
              <Textarea
                id="one-schedule-instructions"
                value={instructions}
                rows={4}
                required
                placeholder={t(
                  "Tell me what is on my calendar today, the weather, and the news I should know about.",
                )}
                onChange={(event) => setInstructions(event.target.value)}
              />
              <FieldDescription>
                {t(
                  "In a scheduled run One cannot ask for approval, so anything that sends, publishes, pays or deletes is skipped.",
                )}
              </FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="one-schedule-kind">{t("Repeat")}</FieldLabel>
                <Select
                  value={when.kind}
                  onValueChange={(value) => {
                    const kind = CRON_PLAN_KINDS.find((item) => item === value);
                    // The custom field starts from what the builder had, so nothing is lost.
                    if (kind) setWhen({ ...when, kind, cron: cron ?? when.cron });
                  }}
                >
                  <SelectTrigger id="one-schedule-kind" className="w-full">
                    <SelectValue>{kindLabels[when.kind]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {CRON_PLAN_KINDS.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {kindLabels[kind]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {when.kind === "custom" ? (
                <Field>
                  <FieldLabel htmlFor="one-schedule-cron">{t("Cron expression")}</FieldLabel>
                  <Input
                    id="one-schedule-cron"
                    value={when.cron}
                    className="font-mono"
                    spellCheck={false}
                    aria-invalid={cron === null}
                    onChange={(event) => setWhen({ ...when, cron: event.target.value })}
                  />
                  <FieldDescription>
                    {t("Minute, hour, day, month, weekday. For example 0 9 * * 1")}
                  </FieldDescription>
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor="one-schedule-time">{t("Time")}</FieldLabel>
                  <Input
                    id="one-schedule-time"
                    type="time"
                    value={when.time}
                    required
                    onChange={(event) => setWhen({ ...when, time: event.target.value })}
                  />
                </Field>
              )}
              {when.kind === "weekly" ? (
                <Field>
                  <FieldLabel htmlFor="one-schedule-weekday">{t("Day of the week")}</FieldLabel>
                  <Select
                    value={String(when.weekday)}
                    onValueChange={(value) => setWhen({ ...when, weekday: Number(value) })}
                  >
                    <SelectTrigger id="one-schedule-weekday" className="w-full">
                      <SelectValue>{cronFormat.weekday(when.weekday)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS.map((weekday) => (
                        <SelectItem key={weekday} value={String(weekday)}>
                          {cronFormat.weekday(weekday)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}
              {when.kind === "monthly" ? (
                <Field>
                  <FieldLabel htmlFor="one-schedule-day">{t("Day of the month")}</FieldLabel>
                  <Input
                    id="one-schedule-day"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={31}
                    value={when.day}
                    onChange={(event) =>
                      setWhen({
                        ...when,
                        day: Math.min(31, Math.max(1, Math.trunc(Number(event.target.value)) || 1)),
                      })
                    }
                  />
                  <FieldDescription>{t("Months without this day are skipped.")}</FieldDescription>
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="one-schedule-timezone">{t("Time zone")}</FieldLabel>
                <Input
                  id="one-schedule-timezone"
                  value={timezone}
                  spellCheck={false}
                  placeholder="Asia/Tokyo"
                  onChange={(event) => setTimezone(event.target.value)}
                />
              </Field>
            </div>
            <p role="status" className="text-sm text-muted-foreground">
              {cron === null
                ? when.kind === "custom"
                  ? t("Enter the five fields of a cron expression.")
                  : t("Choose a time.")
                : cronText(cron)}
            </p>
            {error ? <FieldError>{error}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={!complete || save.isPending}>
              {editing ? t("Save") : t("Create schedule")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
