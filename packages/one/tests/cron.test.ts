import { describe, expect, test } from "vitest";

import { cronMinGapMinutes, isValidTimezone, nextCron, parseCron } from "../src/cron";

const next = (expr: string, timezone: string, from: string) =>
  nextCron(expr, timezone, new Date(from)).toISOString();

describe("parseCron", () => {
  test("reads lists, ranges and steps", () => {
    const cron = parseCron("*/20 8-10,14 1,15 * 1-5");
    expect(cron.minutes).toEqual([0, 20, 40]);
    expect(cron.hours).toEqual([8, 9, 10, 14]);
    expect([...cron.daysOfMonth]).toEqual([1, 15]);
    expect(cron.months.size).toBe(12);
    expect([...cron.daysOfWeek]).toEqual([1, 2, 3, 4, 5]);
  });

  test("a step after a single value runs from it to the end, and 7 is Sunday", () => {
    expect(parseCron("5/20 * * * 7").minutes).toEqual([5, 25, 45]);
    expect([...parseCron("0 0 * * 7").daysOfWeek]).toEqual([0]);
  });

  test.each([
    "",
    "* * * *",
    "* * * * * *",
    "60 * * * *",
    "* 24 * * *",
    "* * 0 * *",
    "* * * 13 *",
    "* * * * 8",
    "5-1 * * * *",
    "*/0 * * * *",
    "a * * * *",
    "1-2-3 * * * *",
    "1/2/3 * * * *",
  ])("refuses %j", (expr) => {
    expect(() => parseCron(expr)).toThrow("Invalid cron expression");
  });
});

describe("cronMinGapMinutes", () => {
  test("is the shortest distance between two runs of a day", () => {
    expect(cronMinGapMinutes("0 7 * * *")).toBe(24 * 60);
    expect(cronMinGapMinutes("*/15 * * * *")).toBe(15);
    expect(cronMinGapMinutes("*/5 9-17 * * 1-5")).toBe(5);
    expect(cronMinGapMinutes("0,50 * * * *")).toBe(10);
    // 23:55 and 00:00 are five minutes apart across midnight.
    expect(cronMinGapMinutes("0,55 0,23 * * *")).toBe(5);
  });
});

describe("nextCron", () => {
  test("is strictly after the given time", () => {
    expect(next("0 7 * * *", "UTC", "2026-12-16T06:59:59Z")).toBe("2026-12-16T07:00:00.000Z");
    expect(next("0 7 * * *", "UTC", "2026-12-16T07:00:00Z")).toBe("2026-12-17T07:00:00.000Z");
  });

  test("evaluates the expression in the schedule's time zone (Asia/Tokyo)", () => {
    // 07:00 in Tokyo is 22:00 UTC the day before.
    expect(next("0 7 * * *", "Asia/Tokyo", "2026-12-16T00:00:00Z")).toBe(
      "2026-12-16T22:00:00.000Z",
    );
    // Friday 18 December, 09:00 in Tokyo: the next weekday morning is Monday the 21st.
    expect(next("0 7 * * 1-5", "Asia/Tokyo", "2026-12-18T00:00:00Z")).toBe(
      "2026-12-20T22:00:00.000Z",
    );
  });

  test("keeps the wall time across a daylight saving change", () => {
    // New York moves from UTC-5 to UTC-4 on 8 March 2026.
    expect(next("0 9 * * *", "America/New_York", "2026-03-07T00:00:00Z")).toBe(
      "2026-03-07T14:00:00.000Z",
    );
    expect(next("0 9 * * *", "America/New_York", "2026-03-07T15:00:00Z")).toBe(
      "2026-03-08T13:00:00.000Z",
    );
  });

  test("a time the clocks skip runs right after the gap, the same night", () => {
    // 02:30 does not exist on 8 March 2026 in New York; 03:30 EDT is 07:30 UTC.
    expect(next("30 2 * * *", "America/New_York", "2026-03-08T05:00:00Z")).toBe(
      "2026-03-08T07:30:00.000Z",
    );
    expect(next("30 2 * * *", "America/New_York", "2026-03-08T08:00:00Z")).toBe(
      "2026-03-09T06:30:00.000Z",
    );
  });

  test("a time the clocks repeat runs once, the first time", () => {
    // 01:30 happens twice on 1 November 2026 in New York: 05:30 UTC (EDT), 06:30 UTC (EST).
    expect(next("30 1 * * *", "America/New_York", "2026-11-01T04:00:00Z")).toBe(
      "2026-11-01T05:30:00.000Z",
    );
    expect(next("30 1 * * *", "America/New_York", "2026-11-01T05:30:00Z")).toBe(
      "2026-11-02T06:30:00.000Z",
    );
  });

  test("restricted day-of-month and day-of-week match either, as in cron", () => {
    // The 1st, or any Monday. 16 December 2026 is a Wednesday; the 21st is a Monday.
    expect(next("0 0 1 * 1", "UTC", "2026-12-16T00:00:00Z")).toBe("2026-12-21T00:00:00.000Z");
    expect(next("0 0 1 * 1", "UTC", "2026-12-29T00:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
  });

  test("finds rare dates and refuses ones that never come", () => {
    expect(next("0 12 29 2 *", "UTC", "2026-12-16T00:00:00Z")).toBe("2028-02-29T12:00:00.000Z");
    expect(() => next("0 0 30 2 *", "UTC", "2026-12-16T00:00:00Z")).toThrow("no matching time");
  });

  test("refuses an unknown time zone", () => {
    expect(() => next("0 7 * * *", "Mars/Olympus", "2026-12-16T00:00:00Z")).toThrow(
      "Invalid time zone",
    );
    expect(isValidTimezone("Asia/Tokyo")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(isValidTimezone("")).toBe(false);
  });
});
