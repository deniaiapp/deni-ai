import { describe, expect, it } from "vitest";
import {
  buildCron,
  cronFromDraft,
  draftFromCron,
  formatTimeInput,
  isCronExpression,
  parseCron,
  parseTimeInput,
  type CronPlan,
} from "./one-cron";

describe("buildCron", () => {
  it("writes each builder choice as a five-field expression", () => {
    expect(buildCron({ kind: "daily", hour: 8, minute: 0 })).toBe("0 8 * * *");
    expect(buildCron({ kind: "weekdays", hour: 7, minute: 30 })).toBe("30 7 * * 1-5");
    expect(buildCron({ kind: "weekly", weekday: 1, hour: 9, minute: 5 })).toBe("5 9 * * 1");
    expect(buildCron({ kind: "monthly", day: 15, hour: 18, minute: 0 })).toBe("0 18 15 * *");
    expect(buildCron({ kind: "custom", cron: "  */15   9-17 * * 1-5 " })).toBe("*/15 9-17 * * 1-5");
  });

  it("keeps out-of-range values inside cron's ranges", () => {
    expect(buildCron({ kind: "monthly", day: 40, hour: 30, minute: -3 })).toBe("0 23 31 * *");
    expect(buildCron({ kind: "weekly", weekday: 9, hour: 1, minute: 1 })).toBe("1 1 * * 6");
  });
});

describe("parseCron", () => {
  it("round-trips every builder choice", () => {
    const plans: CronPlan[] = [
      { kind: "daily", hour: 8, minute: 0 },
      { kind: "weekdays", hour: 7, minute: 30 },
      { kind: "weekly", weekday: 0, hour: 23, minute: 59 },
      { kind: "monthly", day: 31, hour: 0, minute: 0 },
    ];
    for (const plan of plans) expect(parseCron(buildCron(plan))).toEqual(plan);
  });

  it("reads weekday 7 as Sunday", () => {
    expect(parseCron("0 9 * * 7")).toEqual({ kind: "weekly", weekday: 0, hour: 9, minute: 0 });
  });

  it("leaves everything else as a custom expression", () => {
    for (const cron of [
      "*/15 * * * *",
      "0 9 * 1 *",
      "0 9 1 * 1",
      "0 9 * * 1,3",
      "0 9,18 * * *",
      "0 9 * *",
      "0 9 * * * *",
      "61 9 * * *",
    ]) {
      expect(parseCron(cron)).toEqual({ kind: "custom", cron });
    }
  });
});

describe("isCronExpression", () => {
  it("accepts five fields and nothing else", () => {
    expect(isCronExpression("0 8 * * *")).toBe(true);
    expect(isCronExpression(" */5 0-6 1,15 * 1-5 ")).toBe(true);
    expect(isCronExpression("0 8 * *")).toBe(false);
    expect(isCronExpression("0 8 * * * *")).toBe(false);
    expect(isCronExpression("every day")).toBe(false);
    expect(isCronExpression("")).toBe(false);
  });
});

describe("time inputs", () => {
  it("formats and parses HH:MM", () => {
    expect(formatTimeInput({ hour: 8, minute: 5 })).toBe("08:05");
    expect(parseTimeInput("08:05")).toEqual({ hour: 8, minute: 5 });
    expect(parseTimeInput("23:59:30")).toEqual({ hour: 23, minute: 59 });
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("")).toBeNull();
  });
});

describe("drafts", () => {
  it("opens a stored expression in the builder and writes it back unchanged", () => {
    for (const cron of ["0 8 * * *", "30 7 * * 1-5", "5 9 * * 3", "0 18 15 * *", "*/15 * * * *"]) {
      expect(cronFromDraft(draftFromCron(cron))).toBe(cron);
    }
  });

  it("keeps the time when the person switches the kind", () => {
    const draft = draftFromCron("30 7 * * 1-5");
    expect(cronFromDraft({ ...draft, kind: "daily" })).toBe("30 7 * * *");
    expect(cronFromDraft({ ...draft, kind: "weekly", weekday: 5 })).toBe("30 7 * * 5");
    expect(cronFromDraft({ ...draft, kind: "monthly", day: 2 })).toBe("30 7 2 * *");
    expect(cronFromDraft({ ...draft, kind: "custom" })).toBe("30 7 * * 1-5");
  });

  it("is incomplete without a time or with a broken expression", () => {
    const draft = draftFromCron("0 8 * * *");
    expect(cronFromDraft({ ...draft, time: "" })).toBeNull();
    expect(cronFromDraft({ ...draft, kind: "custom", cron: "soon" })).toBeNull();
  });
});
