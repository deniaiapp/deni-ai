export type PlatformModelProvider = "openai" | "anthropic" | "google" | "xai" | "deni";
export type SocialProviderId = "google" | "github";

export type PlatformCapabilities = {
  models: Record<PlatformModelProvider, boolean>;
  features: {
    webSearch: boolean;
    memory: boolean;
    billing: boolean;
    run: boolean;
    one: boolean;
  };
  auth: {
    socialProviders: SocialProviderId[];
    captcha: boolean;
    /** Email sending is configured: verification, password reset and magic links work. */
    email: boolean;
  };
};

/** Used before the root loader has resolved, and when its data is not usable. */
export const DEFAULT_PLATFORM_CAPABILITIES: PlatformCapabilities = {
  models: {
    openai: true,
    anthropic: true,
    google: true,
    xai: true,
    deni: true,
  },
  features: {
    webSearch: true,
    memory: true,
    billing: true,
    run: true,
    one: false,
  },
  auth: {
    socialProviders: ["google", "github"],
    captcha: true,
    email: true,
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The root loader's capabilities, or the defaults when the response is not shaped like
 * them (a proxy on the visitor's network can rewrite a server function's body).
 */
export function resolvePlatformCapabilities(value: unknown): PlatformCapabilities {
  if (
    isRecord(value) &&
    isRecord(value.models) &&
    isRecord(value.features) &&
    isRecord(value.auth) &&
    Array.isArray(value.auth.socialProviders)
  ) {
    return value as PlatformCapabilities;
  }
  return DEFAULT_PLATFORM_CAPABILITIES;
}

export function isModelProviderAvailable(
  capabilities: PlatformCapabilities,
  provider: string,
): boolean {
  return provider in capabilities.models
    ? capabilities.models[provider as PlatformModelProvider]
    : false;
}
