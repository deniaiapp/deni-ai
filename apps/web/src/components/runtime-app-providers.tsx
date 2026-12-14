import { useLoaderData } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers";
import { resolvePlatformCapabilities } from "@/lib/platform-capabilities";

/** App providers with the platform capabilities the root route resolved per request. */
export function RuntimeAppProviders({ children }: { children: ReactNode }) {
  const platformCapabilities = resolvePlatformCapabilities(useLoaderData({ from: "__root__" }));
  return <AppProviders platformCapabilities={platformCapabilities}>{children}</AppProviders>;
}
