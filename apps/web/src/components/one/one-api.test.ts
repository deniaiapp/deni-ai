import { describe, expect, it } from "vitest";
import type { OneTask, OneTaskStatus } from "@deniai/one/contract";
import {
  finishedTasksMark,
  ONE_TASKS_ACTIVE_MS,
  ONE_TASKS_IDLE_MS,
  OneApiError,
  oneFilePath,
  oneTasksInterval,
  oneUnavailableCode,
  parseOneChatError,
  toOneErrorCode,
} from "./one-api";

const task = (id: string, status: OneTaskStatus): OneTask => ({
  id,
  kind: "schedule",
  status,
  title: id,
  scheduleId: null,
  result: null,
  error: null,
  startedAt: null,
  finishedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
});

describe("error codes", () => {
  it("keeps the contract's codes and folds anything else into internal_error", () => {
    expect(toOneErrorCode("usage_limit")).toBe("usage_limit");
    expect(toOneErrorCode("http_502")).toBe("internal_error");
    expect(toOneErrorCode(undefined)).toBe("internal_error");
  });

  it("reads the body useChat puts in the error message", () => {
    expect(parseOneChatError(new Error('{"error":"usage_limit"}'))).toEqual({
      code: "usage_limit",
      detail: null,
    });
    expect(parseOneChatError(new Error('{"error":"busy","message":"A task is running"}'))).toEqual({
      code: "busy",
      detail: "A task is running",
    });
    expect(parseOneChatError(new Error("Failed to fetch"))).toEqual({
      code: "internal_error",
      detail: null,
    });
  });

  it("tells the codes that make One unavailable from the others", () => {
    expect(oneUnavailableCode(new OneApiError(403, "guest_account"))).toBe("guest_account");
    expect(oneUnavailableCode(new OneApiError(404, "one_disabled"))).toBe("one_disabled");
    expect(oneUnavailableCode(new OneApiError(429, "rate_limited"))).toBeNull();
    expect(oneUnavailableCode(new Error("offline"))).toBeNull();
  });
});

describe("task polling", () => {
  it("polls quickly only while a task is queued or running", () => {
    expect(oneTasksInterval(undefined)).toBe(ONE_TASKS_IDLE_MS);
    expect(oneTasksInterval([task("a", "completed")])).toBe(ONE_TASKS_IDLE_MS);
    expect(oneTasksInterval([task("a", "completed"), task("b", "queued")])).toBe(
      ONE_TASKS_ACTIVE_MS,
    );
    expect(oneTasksInterval([task("a", "running")])).toBe(ONE_TASKS_ACTIVE_MS);
  });

  it("changes the mark when a task ends, not while it runs", () => {
    const before = finishedTasksMark([task("a", "completed"), task("b", "running")]);
    expect(finishedTasksMark([task("b", "running"), task("a", "completed")])).toBe(before);
    expect(finishedTasksMark([task("a", "completed"), task("b", "failed")])).not.toBe(before);
    // A run that started and ended between two polls.
    expect(
      finishedTasksMark([task("a", "completed"), task("b", "running"), task("c", "completed")]),
    ).not.toBe(before);
  });
});

describe("oneFilePath", () => {
  it("encodes the workspace path", () => {
    expect(oneFilePath("reports/q3 & q4.md")).toBe("computer/file?path=reports%2Fq3%20%26%20q4.md");
    expect(oneFilePath("a.txt", true)).toBe("computer/file?path=a.txt&download=1");
  });
});
