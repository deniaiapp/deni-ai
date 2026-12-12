import { expect, test } from "vitest";
import {
  deviceClientId,
  deviceClientName,
  deviceKeyName,
  isWithinRedeliveryWindow,
  KEY_REDELIVERY_WINDOW_MS,
  staleDeviceKeyIds,
} from "./device-auth-key";

const now = new Date("2026-04-01T00:10:00Z");

test("a key issued moments ago can be redelivered", () => {
  expect(isWithinRedeliveryWindow(new Date(now.getTime() - 1_000), now)).toBe(true);
});

test("a key older than the window cannot", () => {
  expect(
    isWithinRedeliveryWindow(new Date(now.getTime() - KEY_REDELIVERY_WINDOW_MS - 1), now),
  ).toBe(false);
  expect(isWithinRedeliveryWindow(new Date(now.getTime() - KEY_REDELIVERY_WINDOW_MS), now)).toBe(
    false,
  );
});

test("a row with no issue time is never redeliverable", () => {
  expect(isWithinRedeliveryWindow(null, now)).toBe(false);
});

test("a sign-in is named after the Flixa client that asked for it", () => {
  expect(deviceKeyName(new Headers({ "x-client": "flixa-vscode" }))).toBe("Flixa for VS Code");
  expect(deviceKeyName(new Headers({ "x-client": " Flixa-App " }))).toBe("Flixa App");
});

test("an unknown or missing client gets the generic name, never its own text", () => {
  expect(deviceKeyName(new Headers())).toBe("Flixa");
  expect(deviceKeyName(new Headers({ "x-client": "<b>Admin</b>" }))).toBe("Flixa");
});

test("only known client ids are kept, and stored ids map back to names", () => {
  expect(deviceClientId(new Headers({ "x-client": " Flixa-App " }))).toBe("flixa-app");
  expect(deviceClientId(new Headers({ "x-client": "toString" }))).toBeNull();
  expect(deviceClientName("flixa-cli")).toBe("Flixa CLI");
  expect(deviceClientName("constructor")).toBe("Flixa");
  expect(deviceClientName(null)).toBe("Flixa");
});

test("no sign-in is ended while one more fits under the cap", () => {
  const keys = [
    { id: "a", lastUsedAt: null, createdAt: new Date("2026-01-01") },
    { id: "b", lastUsedAt: null, createdAt: new Date("2026-01-02") },
  ];
  expect(staleDeviceKeyIds(keys, 3)).toEqual([]);
  expect(staleDeviceKeyIds([], 3)).toEqual([]);
});

test("at the cap, the sign-ins unused the longest are ended", () => {
  const keys = [
    { id: "used-lately", lastUsedAt: new Date("2026-03-01"), createdAt: new Date("2026-01-01") },
    { id: "never-used", lastUsedAt: null, createdAt: new Date("2026-02-01") },
    { id: "used-long-ago", lastUsedAt: new Date("2026-01-15"), createdAt: new Date("2026-01-10") },
    { id: "new", lastUsedAt: null, createdAt: new Date("2026-03-02") },
  ];
  expect(staleDeviceKeyIds(keys.slice(0, 3), 3)).toEqual(["used-long-ago"]);
  // Already over the cap (it was lowered): enough are ended for one more to fit.
  expect(staleDeviceKeyIds(keys, 3)).toEqual(["used-long-ago", "never-used"]);
});
