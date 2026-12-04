/**
 * How long an issued Flixa API key stays recoverable after it was handed out.
 * The poll response that carries the key can be lost; within this window the
 * encrypted copy lets the extension fetch it once more. Past it the copy is
 * wiped and the user has to authorize again.
 */
export const KEY_REDELIVERY_WINDOW_MS = 5 * 60 * 1000;

export function keyRedeliveryCutoff(now: Date) {
  return new Date(now.getTime() - KEY_REDELIVERY_WINDOW_MS);
}

/** True while an issued key may still be redelivered. */
export function isWithinRedeliveryWindow(issuedAt: Date | null, now: Date) {
  return issuedAt !== null && issuedAt > keyRedeliveryCutoff(now);
}

/** `x-client` of the Flixa clients (`FLIXA_CLIENT_IDS` in the flixa repository). */
const DEVICE_CLIENT_NAMES: Record<string, string> = {
  "flixa-cli": "Flixa CLI",
  "flixa-vscode": "Flixa for VS Code",
  "flixa-zed": "Flixa for Zed",
  "flixa-app": "Flixa App",
};

/**
 * The name a sign-in is listed under in Settings. The header is the app's own
 * claim, so it is only ever a label: unknown values get the generic name.
 */
export function deviceKeyName(headers: Headers) {
  const client = headers.get("x-client")?.trim().toLowerCase() ?? "";
  return DEVICE_CLIENT_NAMES[client] ?? "Flixa";
}

type DeviceKeyAge = { id: string; lastUsedAt: Date | null; createdAt: Date };

/**
 * The sign-ins to end so that one more fits under `max`: the ones unused the
 * longest (a sign-in never used counts from its creation).
 */
export function staleDeviceKeyIds(keys: DeviceKeyAge[], max: number) {
  const excess = keys.length - (max - 1);
  if (excess <= 0) return [];
  const lastActive = (key: DeviceKeyAge) => (key.lastUsedAt ?? key.createdAt).getTime();
  return keys
    .toSorted((a, b) => lastActive(a) - lastActive(b))
    .slice(0, excess)
    .map((key) => key.id);
}
