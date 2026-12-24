/**
 * Five-field cron (`minute hour day-of-month month day-of-week`) evaluated in an IANA time
 * zone. Fields take `*`, numbers, ranges (`1-5`), lists (`1,15`) and steps (`0-59/15`,
 * `8-18/2`, or a star with a step); day-of-week is 0-7 with both 0 and 7 as Sunday. As in cron, when both day
 * fields are restricted a day matches either. Errors are plain `Error`s; ./schedules.ts
 * turns them into the API's codes.
 */

export type Cron = {
  minutes: number[];
  hours: number[];
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  anyDayOfMonth: boolean;
  anyDayOfWeek: boolean;
};

function parseField(field: string, min: number, max: number, sundayIsSeven = false) {
  const values = new Set<number>();
  for (const token of field.split(",")) {
    const [range, stepRaw, ...rest] = token.split("/");
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (rest.length > 0 || !Number.isInteger(step) || step < 1) throw invalid();
    let start = min;
    let end = max;
    if (range !== "*") {
      const bounds = range.split("-");
      if (bounds.length > 2 || bounds.some((bound) => !/^\d+$/.test(bound))) throw invalid();
      start = Number(bounds[0]);
      // `5/10` means "from 5, every 10", as in cron; a bare `5` is just 5.
      end = bounds.length === 2 ? Number(bounds[1]) : stepRaw === undefined ? start : max;
    }
    if (start < min || end > max || start > end) throw invalid();
    for (let value = start; value <= end; value += step) {
      values.add(sundayIsSeven && value === 7 ? 0 : value);
    }
  }
  return values;
}

function invalid() {
  return new Error("Invalid cron expression");
}

const ascending = (values: Set<number>) => [...values].sort((a, b) => a - b);

export function parseCron(expr: string): Cron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) throw invalid();
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  return {
    minutes: ascending(parseField(minute, 0, 59)),
    hours: ascending(parseField(hour, 0, 23)),
    daysOfMonth: parseField(dayOfMonth, 1, 31),
    months: parseField(month, 1, 12),
    daysOfWeek: parseField(dayOfWeek, 0, 7, true),
    anyDayOfMonth: dayOfMonth === "*",
    anyDayOfWeek: dayOfWeek === "*",
  };
}

/**
 * The shortest time between two runs on a day the expression matches, in minutes
 * (counting the wrap from the day's last run to the next day's first).
 */
export function cronMinGapMinutes(expr: string) {
  const cron = parseCron(expr);
  const times = cron.hours.flatMap((hour) => cron.minutes.map((minute) => hour * 60 + minute));
  let gap = times[0] + 24 * 60 - times[times.length - 1];
  for (let index = 1; index < times.length; index++) {
    gap = Math.min(gap, times[index] - times[index - 1]);
  }
  return gap;
}

/** Whether `timezone` is an IANA zone this runtime knows. */
export function isValidTimezone(timezone: string) {
  if (!timezone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function wallClock(timezone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
  } catch {
    throw new Error(`Invalid time zone: ${timezone}`);
  }
  /** The zone's wall time at `instant`, as if it were UTC (epoch ms). */
  return (instant: number) => {
    const parts = formatter.formatToParts(new Date(instant));
    const number = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(
      number("year"),
      number("month") - 1,
      number("day"),
      number("hour"),
      number("minute"),
    );
  };
}

const DAY_MS = 86_400_000;

/**
 * The instant a wall time happens in the zone. A wall time that happens twice (clocks set
 * back) gives the first; one that never happens (clocks set forward) gives the instant the
 * same distance after the gap, so a 02:30 schedule runs at 03:30 that night, not a day late.
 */
function wallToInstant(toWall: (instant: number) => number, wall: number) {
  // The zone's UTC offset on either side of any change near this wall time.
  const offsets = [wall - DAY_MS, wall + DAY_MS].map((instant) => toWall(instant) - instant);
  const candidates = offsets.map((offset) => wall - offset);
  const exact = candidates.filter((candidate) => toWall(candidate) === wall);
  return exact.length > 0 ? Math.min(...exact) : wall - offsets[0];
}

function dayMatches(cron: Cron, day: Date) {
  if (!cron.months.has(day.getUTCMonth() + 1)) return false;
  const dayOfMonth = cron.daysOfMonth.has(day.getUTCDate());
  const dayOfWeek = cron.daysOfWeek.has(day.getUTCDay());
  if (cron.anyDayOfMonth) return dayOfWeek;
  if (cron.anyDayOfWeek) return dayOfMonth;
  return dayOfMonth || dayOfWeek;
}

/** The first time after `from` the expression matches in `timezone`. */
export function nextCron(expr: string, timezone: string, from: Date = new Date()): Date {
  const cron = parseCron(expr);
  const toWall = wallClock(timezone);
  const after = from.getTime();
  const localNow = toWall(after);
  const firstDay = localNow - (localNow % DAY_MS);
  // Walk the zone's calendar days rather than every minute; five years covers 29 February.
  for (let offset = 0; offset < 366 * 5; offset++) {
    const day = firstDay + offset * DAY_MS;
    if (!dayMatches(cron, new Date(day))) continue;
    let earliest: number | null = null;
    let foundAtHour = 0;
    for (const hour of cron.hours) {
      // Later hours only come later, except within a clock change, which moves a few at most.
      if (earliest !== null && hour > foundAtHour + 3) break;
      for (const minute of cron.minutes) {
        const instant = wallToInstant(toWall, day + hour * 3_600_000 + minute * 60_000);
        if (instant > after && (earliest === null || instant < earliest)) {
          if (earliest === null) foundAtHour = hour;
          earliest = instant;
        }
      }
    }
    if (earliest !== null) return new Date(earliest);
  }
  throw new Error("Cron expression has no matching time in the next five years");
}
