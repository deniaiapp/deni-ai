import { createHash, randomBytes } from "node:crypto";

import { MCP_PROTOCOL_VERSION } from "./mcp";
import { publicFetch } from "./net";

/**
 * OAuth for connected apps, following the MCP authorization spec: protected resource
 * metadata (RFC 9728) points at the authorization server, whose metadata (RFC 8414) gives
 * the endpoints. One registers itself as a client dynamically (RFC 7591), so only servers
 * that allow that can be connected. Every authorization uses PKCE and names the MCP server
 * as the resource (RFC 8707). Every request goes through `publicFetch`: the endpoints come
 * from a server the person named.
 */

/** The client registration and endpoints of a connection, and its tokens once signed in. */
export type OneOAuth = {
  resource: string;
  issuer?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  tokenAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  redirectUri: string;
  scope?: string;
  accessToken?: string;
  refreshToken?: string;
  /** Epoch milliseconds; absent when the server did not say. */
  expiresAt?: number;
};

type ResourceMetadata = {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
};

type ServerMetadata = {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  registration_endpoint?: string;
  token_endpoint_auth_methods_supported?: string[];
  code_challenge_methods_supported?: string[];
};

const base64Url = (buffer: Buffer) => buffer.toString("base64url");

async function getJson<T>(url: string): Promise<T | null> {
  const response = await publicFetch(url, { headers: { Accept: "application/json" } }).catch(
    () => null,
  );
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => undefined);
    return null;
  }
  return (await response.json().catch(() => null)) as T | null;
}

/** Well-known URLs for a resource or issuer: path-aware first, then the origin root. */
function wellKnown(base: string, suffix: string) {
  const url = new URL(base);
  const path = url.pathname.replace(/\/+$/, "");
  return [
    ...new Set([
      `${url.origin}/.well-known/${suffix}${path}`,
      `${url.origin}/.well-known/${suffix}`,
    ]),
  ];
}

function headerParam(header: string | null, name: string) {
  return (
    header?.match(new RegExp(`${name}="([^"]*)"`, "i"))?.[1] ??
    header?.match(new RegExp(`${name}=([^\\s,]+)`, "i"))?.[1]
  );
}

/** Ask the MCP server without credentials; a 401 names its resource metadata and scopes. */
async function probe(mcpUrl: string) {
  const response = await publicFetch(mcpUrl, {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "Deni One", version: "1.0.0" },
      },
    }),
  });
  await response.body?.cancel().catch(() => undefined);
  const header = response.headers.get("www-authenticate");
  return {
    status: response.status,
    resourceMetadata: headerParam(header, "resource_metadata"),
    scope: headerParam(header, "scope"),
  };
}

async function serverMetadata(issuer: string) {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, "");
  const candidates = new Set([
    ...wellKnown(issuer, "oauth-authorization-server"),
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ]);
  for (const candidate of candidates) {
    const metadata = await getJson<ServerMetadata>(candidate);
    if (metadata?.authorization_endpoint && metadata.token_endpoint) return metadata;
  }
  return null;
}

/** Whether the server wants OAuth, and if so where to authorize. Null: no sign-in needed. */
async function discover(mcpUrl: string) {
  const challenge = await probe(mcpUrl);
  let resource: ResourceMetadata | null = null;
  for (const candidate of challenge.resourceMetadata
    ? [challenge.resourceMetadata]
    : wellKnown(mcpUrl, "oauth-protected-resource")) {
    resource = await getJson<ResourceMetadata>(candidate);
    if (resource) break;
  }
  if (challenge.status !== 401 && !resource) return null;
  // Servers from before protected resource metadata act as their own authorization server.
  const issuer = resource?.authorization_servers?.[0] ?? new URL(mcpUrl).origin;
  const metadata = await serverMetadata(issuer);
  if (!metadata?.authorization_endpoint || !metadata.token_endpoint) {
    throw new Error("This app does not publish how to sign in.");
  }
  // The spec requires refusing servers that do not advertise PKCE.
  if (!metadata.code_challenge_methods_supported?.includes("S256")) {
    throw new Error("This app does not support secure sign-in (PKCE).");
  }
  return {
    resource: resource?.resource ?? mcpUrl,
    metadata,
    scope: challenge.scope ?? resource?.scopes_supported?.join(" "),
  };
}

async function registerClient(metadata: ServerMetadata, redirectUri: string) {
  if (!metadata.registration_endpoint) {
    throw new Error("This app needs a registered client, which Deni One does not have for it.");
  }
  const methods = metadata.token_endpoint_auth_methods_supported;
  const requested: OneOAuth["tokenAuthMethod"] =
    !methods || methods.includes("none")
      ? "none"
      : methods.includes("client_secret_post")
        ? "client_secret_post"
        : "client_secret_basic";
  const response = await publicFetch(metadata.registration_endpoint, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Deni One",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: requested,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    client_id?: string;
    client_secret?: string;
    token_endpoint_auth_method?: string;
  };
  if (!response.ok || !body.client_id) {
    throw new Error("Deni One could not register with this app.");
  }
  return {
    clientId: body.client_id,
    clientSecret: body.client_secret,
    tokenAuthMethod: (body.token_endpoint_auth_method ??
      (body.client_secret ? "client_secret_basic" : requested)) as OneOAuth["tokenAuthMethod"],
  };
}

/**
 * Start a sign-in: discover the endpoints, register a client unless `previous` already has
 * one for the same server and redirect, and build the URL to send the browser to. Null
 * when the server does not use OAuth. The caller keeps `verifier` until the callback.
 */
export async function beginOAuth(options: {
  mcpUrl: string;
  redirectUri: string;
  state: string;
  previous?: OneOAuth | null;
}): Promise<{ authorizeUrl: string; verifier: string; oauth: OneOAuth } | null> {
  const discovered = await discover(options.mcpUrl);
  if (!discovered) return null;
  const { metadata } = discovered;
  const previous = options.previous;
  // Keep an earlier registration, so repeat sign-ins do not pile up clients at the server.
  const client =
    previous?.clientId &&
    previous.tokenEndpoint === metadata.token_endpoint &&
    previous.redirectUri === options.redirectUri
      ? {
          clientId: previous.clientId,
          clientSecret: previous.clientSecret,
          tokenAuthMethod: previous.tokenAuthMethod,
        }
      : await registerClient(metadata, options.redirectUri);
  const verifier = base64Url(randomBytes(32));
  const url = new URL(metadata.authorization_endpoint!);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", base64Url(createHash("sha256").update(verifier).digest()));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", discovered.resource);
  if (discovered.scope) url.searchParams.set("scope", discovered.scope);
  if (url.protocol !== "https:") throw new Error("This app's sign-in page is not secure.");
  return {
    authorizeUrl: url.toString(),
    verifier,
    oauth: {
      resource: discovered.resource,
      issuer: metadata.issuer,
      authorizationEndpoint: metadata.authorization_endpoint!,
      tokenEndpoint: metadata.token_endpoint!,
      ...client,
      redirectUri: options.redirectUri,
      scope: discovered.scope,
    },
  };
}

type Tokens = { accessToken: string; refreshToken?: string; expiresAt?: number; scope?: string };

async function tokenRequest(
  oauth: OneOAuth,
  params: Record<string, string>,
): Promise<Tokens | { error: string }> {
  const body = new URLSearchParams({ ...params, resource: oauth.resource });
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (oauth.tokenAuthMethod === "client_secret_basic" && oauth.clientSecret) {
    const credentials = `${encodeURIComponent(oauth.clientId)}:${encodeURIComponent(oauth.clientSecret)}`;
    headers.Authorization = `Basic ${Buffer.from(credentials).toString("base64")}`;
  } else {
    body.set("client_id", oauth.clientId);
    if (oauth.clientSecret) body.set("client_secret", oauth.clientSecret);
  }
  const response = await publicFetch(oauth.tokenEndpoint, { method: "POST", headers, body });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!response.ok || !data.access_token) return { error: data.error ?? `http_${response.status}` };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt:
      typeof data.expires_in === "number" ? Date.now() + data.expires_in * 1000 : undefined,
    scope: data.scope,
  };
}

/** Finish a sign-in with the code the authorization server sent back. */
export async function exchangeCode(
  oauth: OneOAuth,
  params: { code: string; verifier: string },
): Promise<OneOAuth> {
  const result = await tokenRequest(oauth, {
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: oauth.redirectUri,
    code_verifier: params.verifier,
  });
  if ("error" in result) throw new Error("The app refused the sign-in. Start again.");
  return {
    ...oauth,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresAt: result.expiresAt,
    scope: result.scope ?? oauth.scope,
  };
}

/**
 * New tokens from the refresh token. Null when there is none or the request failed for
 * now; a grant the server rejected comes back without tokens, so the person signs in again.
 */
export async function refreshTokens(oauth: OneOAuth): Promise<OneOAuth | null> {
  if (!oauth.refreshToken) return null;
  const result = await tokenRequest(oauth, {
    grant_type: "refresh_token",
    refresh_token: oauth.refreshToken,
  }).catch(() => ({ error: "request_failed" }));
  if ("error" in result) {
    return result.error === "invalid_grant"
      ? { ...oauth, accessToken: undefined, refreshToken: undefined, expiresAt: undefined }
      : null;
  }
  // Servers that rotate refresh tokens send a new one; others expect the old one again.
  return {
    ...oauth,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken ?? oauth.refreshToken,
    expiresAt: result.expiresAt,
    scope: result.scope ?? oauth.scope,
  };
}

/** The access token runs out within a minute (or already has). */
export const tokenExpiring = (oauth: OneOAuth) =>
  Boolean(oauth.expiresAt && oauth.expiresAt - Date.now() < 60_000);
