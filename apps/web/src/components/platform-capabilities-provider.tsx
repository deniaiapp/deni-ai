import { createContext, useContext, type ReactNode } from "react";
import {
  DEFAULT_PLATFORM_CAPABILITIES,
  type PlatformCapabilities,
} from "@/lib/platform-capabilities";

const PlatformCapabilitiesContext = createContext<PlatformCapabilities>(
  DEFAULT_PLATFORM_CAPABILITIES,
);

export function PlatformCapabilitiesProvider({
  value,
  children,
}: {
  value: PlatformCapabilities;
  children: ReactNode;
}) {
  return (
    <PlatformCapabilitiesContext.Provider value={value}>
      {children}
    </PlatformCapabilitiesContext.Provider>
  );
}

export function usePlatformCapabilities(): PlatformCapabilities {
  return useContext(PlatformCapabilitiesContext);
}
