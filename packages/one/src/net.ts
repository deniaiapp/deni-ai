import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { OneError } from "./errors";

/**
 * Requests to servers a person names (connected apps and what their OAuth metadata points
 * at) are made from our network, so they only go to public `https:` hosts: never to
 * loopback, private, link-local or otherwise reserved addresses, and never along a redirect.
 * The address is checked when the name is resolved; the request resolves it again, so a
 * host that changes its answer in between is not covered (DNS rebinding).
 */

function ipv4IsPublic(address: string) {
  const [a, b, c] = address.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // protocol assignments, TEST-NET
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  return a < 224; // multicast and reserved
}

function ipv6IsPublic(address: string) {
  const value = address.toLowerCase().split("%")[0];
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4IsPublic(mapped[1]);
  if (value === "::" || value === "::1" || value.startsWith("::ffff:")) return false;
  if (value.startsWith("64:ff9b:")) return false; // NAT64 can reach private IPv4
  const first = Number.parseInt(value.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return false; // multicast
  return first !== 0; // ::/16 holds the embedded-IPv4 and unspecified forms
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return ipv4IsPublic(address);
  if (family === 6) return ipv6IsPublic(address);
  return false;
}

const refused = (message: string) => new OneError("invalid_connection", message);

/** A URL our server may call; throws `invalid_connection` otherwise. */
export async function assertPublicUrl(value: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw refused("The address is not a valid URL.");
  }
  if (url.protocol !== "https:") throw refused("The address must start with https://.");
  if (url.username || url.password) throw refused("The address must not contain credentials.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [host]
    : await lookup(host, { all: true }).then(
        (results) => results.map((result) => result.address),
        () => [],
      );
  if (addresses.length === 0) throw refused("The address could not be found.");
  if (!addresses.every(isPublicAddress)) {
    throw refused("The address points to a private network and cannot be connected.");
  }
  return url;
}

const REQUEST_TIMEOUT_MS = 30_000;

/** `fetch` for a person-named server: public hosts only, no redirects, a time limit. */
export async function publicFetch(url: string, init: RequestInit = {}): Promise<Response> {
  await assertPublicUrl(url);
  return fetch(url, {
    ...init,
    redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}
