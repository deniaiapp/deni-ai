/**
 * The schedule builder of Deni One: the friendly choices (every day, weekdays, a weekday,
 * a day of the month) and the five-field cron expression the API stores. Pure.
 */

export type CronTime = { hour: number; minute: number };

export type CronPlan =
  | ({ kind: "daily" } & CronTime)
  | ({ kind: "weekdays" } & CronTime)
  /** `weekday`: 0 (Sunday) to 6 (Saturday). */
  | ({ kind: "weekly"; weekday: number } & CronTime)
  /** `day`: 1 to 31; a month without that day is skipped by cron. */
  | ({ kind: "monthly"; day: number } & CronTime)
  | { kind: "custom"; cron: string };

export type CronPlanKind = CronPlan["kind"];

export const CRON_PLAN_KINDS: readonly CronPlanKind[] = [
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "custom",
];

const INTEGER = /^\d{1,2}$/;
const FIELD = /^[\d*/,-]+$/;

function integer(value: string | undefined, min: number, max: number) {
  if (!value || !INTEGER.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

function clamp(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : min;
}

/** Five fields of digits, `*`, `/`, `,` and `-`. The server does the full validation. */
export function isCronExpression(value: string) {
  const fields = value.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => FIELD.test(field));
}

export function buildCron(plan: CronPlan): string {
  if (plan.kind === "custom") return plan.cron.trim().split(/\s+/).join(" ");
  const time = `${clamp(plan.minute, 0, 59)} ${clamp(plan.hour, 0, 23)}`;
  switch (plan.kind) {
    case "daily":
      return `${time} * * *`;
    case "weekdays":
      return `${time} * * 1-5`;
    case "weekly":
      return `${time} * * ${clamp(plan.weekday, 0, 6)}`;
    case "monthly":
      return `${time} ${clamp(plan.day, 1, 31)} * *`;
  }
}

/** The builder choice a cron expression came from; anything else is `custom`. */
export function parseCron(cron: string): CronPlan {
  const normalized = cron.trim().split(/\s+/).join(" ");
  const custom: CronPlan = { kind: "custom", cron: normalized };
  const [minuteField, hourField, dayField, monthField, weekdayField, ...rest] =
    normalized.split(" ");
  if (rest.length || weekdayField === undefined) return custom;
  const minute = integer(minuteField, 0, 59);
  const hour = integer(hourField, 0, 23);
  if (minute === null || hour === null || monthField !== "*") return custom;
  const time = { hour, minute };
  if (dayField === "*") {
    if (weekdayField === "*") return { kind: "daily", ...time };
    if (weekdayField === "1-5") return { kind: "weekdays", ...time };
    const weekday = integer(weekdayField, 0, 7);
    return weekday === null ? custom : { kind: "weekly", weekday: weekday % 7, ...time };
  }
  const day = integer(dayField, 1, 31);
  return day === null || weekdayField !== "*" ? custom : { kind: "monthly", day, ...time };
}

/** The value of an `<input type="time">` for a time of day. */
export function formatTimeInput({ hour, minute }: CronTime) {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseTimeInput(value: string): CronTime | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = integer(match[1], 0, 23);
  const minute = integer(match[2], 0, 59);
  return hour === null || minute === null ? null : { hour, minute };
}

/** What the form edits: every choice keeps its own fields while the person switches kinds. */
export type CronDraft = {
  kind: CronPlanKind;
  time: string;
  weekday: number;
  day: number;
  cron: string;
};

export function draftFromCron(cron: string): CronDraft {
  const plan = parseCron(cron);
  return {
    kind: plan.kind,
    time: plan.kind === "custom" ? "08:00" : formatTimeInput(plan),
    weekday: plan.kind === "weekly" ? plan.weekday : 1,
    day: plan.kind === "monthly" ? plan.day : 1,
    cron: plan.kind === "custom" ? plan.cron : buildCron(plan),
  };
}

/** The cron expression of a draft, or null while it is not complete. */
export function cronFromDraft(draft: CronDraft): string | null {
  if (draft.kind === "custom") {
    return isCronExpression(draft.cron) ? buildCron({ kind: "custom", cron: draft.cron }) : null;
  }
  const time = parseTimeInput(draft.time);
  if (!time) return null;
  switch (draft.kind) {
    case "daily":
      return buildCron({ kind: "daily", ...time });
    case "weekdays":
      return buildCron({ kind: "weekdays", ...time });
    case "weekly":
      return buildCron({ kind: "weekly", weekday: draft.weekday, ...time });
    case "monthly":
      return buildCron({ kind: "monthly", day: draft.day, ...time });
  }
}
