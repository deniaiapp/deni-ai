import { describe, expect, test } from "vitest";
import {
  DEFAULT_PLATFORM_CAPABILITIES,
  type PlatformCapabilities,
  resolvePlatformCapabilities,
} from "./platform-capabilities";

const capabilities: PlatformCapabilities = {
  models: { openai: true, anthropic: false, google: true, xai: false, deni: true },
  features: { webSearch: false, memory: true, billing: true, run: false, one: false },
  auth: { socialProviders: ["github"], captcha: false, email: true },
};

describe("resolvePlatformCapabilities", () => {
  test("keeps the loader's capabilities", () => {
    expect(resolvePlatformCapabilities(capabilities)).toBe(capabilities);
  });

  test.each([undefined, null, "<html></html>", {}, { models: {}, features: {} }])(
    "falls back to the defaults for %j",
    (value) => {
      expect(resolvePlatformCapabilities(value)).toBe(DEFAULT_PLATFORM_CAPABILITIES);
    },
  );
});
