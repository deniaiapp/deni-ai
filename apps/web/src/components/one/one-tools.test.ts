import { describe, expect, it } from "vitest";
import type { OneMessage } from "@deniai/one/contract";
import {
  awaitingReply,
  callAppArguments,
  callAppTarget,
  isOneToolPart,
  needsPersonApproval,
  oneToolDetail,
  oneToolName,
  oneToolPhase,
  rawToolName,
  snippet,
} from "./one-tools";

describe("tool names", () => {
  it("reads static and dynamic tool parts", () => {
    expect(isOneToolPart({ type: "tool-runCommand" })).toBe(true);
    expect(isOneToolPart({ type: "dynamic-tool" })).toBe(true);
    expect(isOneToolPart({ type: "text" })).toBe(false);
    expect(oneToolName({ type: "tool-runCommand" })).toBe("runCommand");
    expect(oneToolName({ type: "dynamic-tool", toolName: "callApp" })).toBe("callApp");
  });

  it("keeps the raw name of a tool the contract does not list", () => {
    const part = { type: "tool-somethingNew" };
    expect(oneToolName(part)).toBeNull();
    expect(rawToolName(part)).toBe("somethingNew");
  });
});

describe("oneToolPhase", () => {
  it("maps the AI SDK states", () => {
    expect(oneToolPhase({ type: "tool-webSearch", state: "input-streaming" }, true)).toBe(
      "running",
    );
    expect(oneToolPhase({ type: "tool-webSearch", state: "input-available" }, true)).toBe(
      "running",
    );
    expect(oneToolPhase({ type: "tool-webSearch", state: "output-available" }, true)).toBe("done");
    expect(oneToolPhase({ type: "tool-webSearch", state: "output-error" }, true)).toBe("failed");
    expect(oneToolPhase({ type: "tool-callApp", state: "approval-requested" }, false)).toBe(
      "approval",
    );
    expect(oneToolPhase({ type: "tool-callApp", state: "output-denied" }, false)).toBe("denied");
  });

  it("does not show an old unfinished call as running", () => {
    expect(oneToolPhase({ type: "tool-webSearch", state: "input-available" }, false)).toBe(
      "stopped",
    );
  });

  it("follows the person's answer once it is given", () => {
    const part = { type: "tool-callApp", state: "approval-responded" };
    expect(oneToolPhase({ ...part, approval: { id: "a", approved: true } }, true)).toBe("running");
    expect(oneToolPhase({ ...part, approval: { id: "a", approved: false } }, true)).toBe("denied");
  });
});

describe("needsPersonApproval", () => {
  it("ignores automatic approvals", () => {
    expect(needsPersonApproval({ type: "tool-callApp" })).toBe(false);
    expect(needsPersonApproval({ type: "tool-callApp", approval: { id: "a" } })).toBe(true);
    expect(
      needsPersonApproval({ type: "tool-callApp", approval: { id: "a", isAutomatic: true } }),
    ).toBe(false);
  });
});

describe("oneToolDetail", () => {
  it("picks the detail of each tool", () => {
    expect(oneToolDetail("runCommand", { command: "ls  -la\n/tmp" })).toEqual({
      text: "ls -la /tmp",
      mono: true,
    });
    expect(oneToolDetail("writeFile", { path: "reports/q3.md", content: "…" })).toEqual({
      text: "reports/q3.md",
      mono: true,
    });
    expect(oneToolDetail("webSearch", { query: "weather in Tokyo" })).toEqual({
      text: "weather in Tokyo",
      mono: false,
    });
    expect(oneToolDetail("createSchedule", { name: "Morning briefing" })?.text).toBe(
      "Morning briefing",
    );
    expect(
      oneToolDetail("callApp", { app: "Linear", tool: "create_issue", explanation: "File a bug" }),
    ).toEqual({ text: "File a bug", mono: false });
  });

  it("is null without a usable input", () => {
    expect(oneToolDetail("runCommand", undefined)).toBeNull();
    expect(oneToolDetail("runCommand", { command: "   " })).toBeNull();
    expect(oneToolDetail("listSchedules", {})).toBeNull();
    expect(oneToolDetail(null, { command: "ls" })).toBeNull();
  });
});

describe("callApp helpers", () => {
  it("reads the app, the tool and the arguments", () => {
    const input = { app: "Linear", tool: "create_issue", arguments: { title: "Bug" } };
    expect(callAppTarget(input)).toEqual({ app: "Linear", tool: "create_issue" });
    expect(callAppArguments(input)).toBe('{\n  "title": "Bug"\n}');
    expect(callAppArguments({ arguments: {} })).toBeNull();
    expect(callAppTarget(null)).toEqual({ app: null, tool: null });
  });
});

describe("snippet", () => {
  it("collapses whitespace and truncates", () => {
    expect(snippet("a\n b")).toBe("a b");
    expect(snippet("abcdef", 4)).toBe("abc…");
    expect(snippet("  ")).toBeUndefined();
  });
});

describe("awaitingReply", () => {
  const message = (role: "user" | "assistant", parts: OneMessage["parts"]): OneMessage => ({
    id: role,
    role,
    parts,
  });

  it("is true until the reply shows text or a step", () => {
    expect(awaitingReply([])).toBe(true);
    expect(awaitingReply([message("user", [{ type: "text", text: "hi" }])])).toBe(true);
    expect(awaitingReply([message("assistant", [{ type: "text", text: " " }])])).toBe(true);
    expect(awaitingReply([message("assistant", [{ type: "text", text: "Hello" }])])).toBe(false);
  });
});
