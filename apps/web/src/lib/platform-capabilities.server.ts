import { env } from "@/env";
import { isEmailConfigured } from "@/lib/email";
import type { PlatformCapabilities, SocialProviderId } from "./platform-capabilities";

function hasValue(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

/**
 * Derives capabilities from the current environment. Call it after a request-time
 * API (e.g. `connection()`) in anything that is prerendered; otherwise the value is
 * fixed at `next build`, when server secrets are usually absent (CI image builds).
 */
export function getPlatformCapabilities(): PlatformCapabilities {
  const hasDeniApi = hasValue(env.DENI_API_KEY);
  const hasStripeSecret = hasValue(env.STRIPE_SECRET_KEY);
  const hasStripePublishableKey = hasValue(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  const billingExplicitlyDisabled = ["1", "true"].includes(
    env.NEXT_PUBLIC_BILLING_DISABLED?.trim().toLowerCase() ?? "",
  );

  const socialProviders: SocialProviderId[] = [];
  if (hasValue(env.GOOGLE_CLIENT_ID) && hasValue(env.GOOGLE_CLIENT_SECRET)) {
    socialProviders.push("google");
  }
  if (hasValue(env.GITHUB_CLIENT_ID) && hasValue(env.GITHUB_CLIENT_SECRET)) {
    socialProviders.push("github");
  }

  return {
    // Every catalog model is called through the Deni AI API (`provider: "deni"`).
    models: {
      openai: hasDeniApi,
      anthropic: hasDeniApi,
      google: hasDeniApi,
      xai: hasDeniApi,
      deni: hasDeniApi,
    },
    features: {
      webSearch: hasValue(env.EXA_API_KEY),
      memory: hasDeniApi,
      billing: hasStripeSecret && hasStripePublishableKey && !billingExplicitlyDisabled,
      run: env.RUN_ENABLED !== false,
      one: env.ONE_ENABLED === true,
    },
    auth: {
      socialProviders,
      captcha: hasValue(env.TURNSTILE_SECRET_KEY) && hasValue(env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
      email: isEmailConfigured(),
    },
  };
}

/** For request-time server code (route handlers, tRPC, libs). Not for prerendered UI. */
export const platformCapabilities = getPlatformCapabilities();
