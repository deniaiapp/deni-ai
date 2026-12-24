import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { oneConfig } from "./runtime";

const PREFIX = "enc:v1:";

/** AES-256-GCM with the deployment's key: `enc:v1:<iv>.<tag>.<ciphertext>` (base64url). */
export function encryptSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", oneConfig().encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

/** Throws on anything that was not written by {@link encryptSecret} with this key. */
export function decryptSecret(value: string) {
  if (!value.startsWith(PREFIX)) throw new Error("Stored secret is not encrypted");
  const [ivRaw, tagRaw, ciphertextRaw] = value.slice(PREFIX.length).split(".");
  if (!ivRaw || !tagRaw || !ciphertextRaw) throw new Error("Invalid encrypted secret");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    oneConfig().encryptionKey,
    Buffer.from(ivRaw, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextRaw, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
