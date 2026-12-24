import { createHash } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

import { toolApproval } from "../src/agent";
import {
  addConnection,
  appCallPreapproved,
  callApp,
  connectionCatalog,
  finishSignIn,
  listApps,
  listConnections,
  listConnectionTools,
  removeConnection,
  startSignIn,
  updateConnection,
} from "../src/connections";
import { assertPublicUrl, isPublicAddress } from "../src/net";
import { decryptSecret, encryptSecret } from "../src/secrets";
import { configureOneForTest } from "../src/testing";
import { rows, useOneTestDb } from "./helpers";

const testDb = useOneTestDb();

// A public address literal: no DNS lookup, and every request to it is answered by the stub.
const HOST = "https://93.184.216.34";
const ORIGIN = "https://deniai.app";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("secrets", () => {
  test("round trip through AES-GCM, with a fresh nonce each time", () => {
    const first = encryptSecret("sk-live-123");
    const second = encryptSecret("sk-live-123");
    expect(first).toMatch(/^enc:v1:/);
    expect(first).not.toContain("sk-live-123");
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe("sk-live-123");
    expect(decryptSecret(second)).toBe("sk-live-123");
  });

  test("a tampered or foreign value does not decrypt", () => {
    const value = encryptSecret("sk-live-123");
    const tampered = `${value.slice(0, -2)}${value.endsWith("A") ? "B" : "A"}A`;
    expect(() => decryptSecret(tampered)).toThrow();
    expect(() => decryptSecret("sk-live-123")).toThrow("not encrypted");
    configureOneForTest(testDb, { config: { encryptionKey: Buffer.alloc(32, 9) } });
    expect(() => decryptSecret(value)).toThrow();
  });

  test("a connection's bearer token is stored encrypted and never returned", async () => {
    const { connection, authorizeUrl } = await addConnection(
      "alice",
      { name: "Internal", url: `${HOST}/mcp`, secret: "tok_secret_abc" },
      ORIGIN,
    );

    expect(authorizeUrl).toBeUndefined();
    expect(connection).toMatchObject({ name: "Internal", auth: "secret", signedIn: true });
    expect(JSON.stringify(await listConnections("alice"))).not.toContain("tok_secret_abc");
    const [row] = await rows<{ secret: string }>(testDb, `SELECT secret FROM one_connections`);
    expect(row.secret).toMatch(/^enc:v1:/);
    expect(row.secret).not.toContain("tok_secret_abc");
    expect(decryptSecret(row.secret)).toBe("tok_secret_abc");
  });
});

describe("addresses", () => {
  test.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "not-an-address",
  ])("%s is not public", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  test.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "192.0.78.9", "2606:4700::1111"])(
    "%s is public",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  test.each([
    "https://127.0.0.1/mcp",
    "https://10.0.0.5:8443/mcp",
    "https://[::1]/mcp",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/mcp",
    "http://93.184.216.34/mcp",
    "ftp://93.184.216.34/mcp",
    "https://user:pass@93.184.216.34/mcp",
    "not a url",
    "",
  ])("a connection to %j is refused and nothing is saved", async (url) => {
    await expect(addConnection("alice", { name: "Bad", url }, ORIGIN)).rejects.toMatchObject({
      name: "OneError",
      code: "invalid_connection",
      status: 400,
    });
    expect(await listConnections("alice")).toEqual([]);
  });

  test("a public address is accepted", async () => {
    await expect(assertPublicUrl(`${HOST}/mcp`)).resolves.toBeInstanceOf(URL);
  });
});

describe("catalog", () => {
  test("offers OAuth apps over https and leaves Slack out", () => {
    const catalog = connectionCatalog();
    expect(catalog.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(["notion", "linear", "sentry", "atlassian", "stripe"]),
    );
    expect(catalog.map((entry) => entry.id)).not.toContain("slack");
    for (const entry of catalog) {
      expect(entry.url).toMatch(/^https:\/\//);
      expect(entry.auth).toBe("oauth");
      expect(entry.description.en).toBeTruthy();
      expect(entry.description.ja).toBeTruthy();
    }
    expect(new Set(catalog.map((entry) => entry.id)).size).toBe(catalog.length);
  });

  test("an unknown catalog id is refused", async () => {
    await expect(addConnection("alice", { catalogId: "nope" }, ORIGIN)).rejects.toMatchObject({
      code: "invalid_connection",
    });
  });
});

type Rpc = { id?: string; method: string; params?: { name?: string; arguments?: unknown } };

/**
 * A fake MCP server with OAuth at {@link HOST}: protected resource and authorization
 * server metadata, dynamic client registration, a PKCE-checking token endpoint, and the
 * MCP endpoint itself, which answers `tools/list` as an event stream.
 */
function stubServer() {
  const server = {
    registrations: 0,
    tokenRequests: [] as URLSearchParams[],
    challenge: "",
    accessToken: "at-1",
    calls: [] as Rpc[],
  };
  const json = (body: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(body), {
      ...init,
      headers: { "content-type": "application/json", ...init.headers },
    });
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(HOST);
    expect(init.redirect).toBe("error");
    const headers = new Headers(init.headers);
    switch (url.pathname) {
      case "/.well-known/oauth-protected-resource":
        return json({ resource: `${HOST}/mcp`, authorization_servers: [HOST] });
      case "/.well-known/oauth-authorization-server":
        return json({
          issuer: HOST,
          authorization_endpoint: `${HOST}/authorize`,
          token_endpoint: `${HOST}/token`,
          registration_endpoint: `${HOST}/register`,
          code_challenge_methods_supported: ["S256"],
        });
      case "/register":
        server.registrations++;
        return json({ client_id: `client-${server.registrations}` }, { status: 201 });
      case "/token": {
        const body = new URLSearchParams(String(init.body));
        server.tokenRequests.push(body);
        if (body.get("grant_type") === "refresh_token") {
          if (body.get("refresh_token") !== "rt-1")
            return json({ error: "invalid_grant" }, { status: 400 });
          server.accessToken = "at-2";
          return json({ access_token: "at-2", refresh_token: "rt-2", expires_in: 3600 });
        }
        const challenge = createHash("sha256")
          .update(body.get("code_verifier") ?? "")
          .digest("base64url");
        if (body.get("code") !== "code-1" || challenge !== server.challenge) {
          return json({ error: "invalid_grant" }, { status: 400 });
        }
        return json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 });
      }
      case "/mcp": {
        if (headers.get("authorization") !== `Bearer ${server.accessToken}`) {
          return new Response(null, {
            status: 401,
            headers: {
              "www-authenticate": `Bearer resource_metadata="${HOST}/.well-known/oauth-protected-resource"`,
            },
          });
        }
        const rpc = JSON.parse(String(init.body)) as Rpc;
        server.calls.push(rpc);
        if (rpc.method === "initialize") {
          return json(
            { jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } },
            { headers: { "mcp-session-id": "session-1" } },
          );
        }
        if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
        expect(headers.get("mcp-session-id")).toBe("session-1");
        if (rpc.method === "tools/list") {
          const result = {
            tools: [
              {
                name: "search",
                description: "Search pages",
                annotations: { readOnlyHint: true, title: "Search" },
              },
              { name: "create_page", description: "Create a page" },
            ],
          };
          // A server notification first, then the answer, as a stream.
          const stream =
            `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" })}\n\n` +
            `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result })}\n\n`;
          return new Response(stream, { headers: { "content-type": "text/event-stream" } });
        }
        if (rpc.method === "tools/call") {
          return json({
            jsonrpc: "2.0",
            id: rpc.id,
            result:
              rpc.params?.name === "search"
                ? { content: [{ type: "text", text: "Found: Roadmap" }] }
                : { content: [{ type: "text", text: "No permission" }], isError: true },
          });
        }
        return json({ jsonrpc: "2.0", id: rpc.id, error: { message: "Unknown method" } });
      }
      default:
        return new Response(null, { status: 404 });
    }
  });
  return server;
}

/** Add the fake server as a custom app and finish its sign-in. */
async function connect(server: ReturnType<typeof stubServer>, userId = "alice") {
  const added = await addConnection(userId, { name: "Acme", url: `${HOST}/mcp` }, ORIGIN);
  const authorize = new URL(added.authorizeUrl!);
  server.challenge = authorize.searchParams.get("code_challenge")!;
  const state = authorize.searchParams.get("state")!;
  return { added, authorize, state };
}

describe("OAuth sign-in", () => {
  test("registers a client, keeps the PKCE verifier server-side and stores tokens encrypted", async () => {
    const server = stubServer();
    const { added, authorize, state } = await connect(server);

    expect(added.connection).toMatchObject({ name: "Acme", auth: "oauth", signedIn: false });
    expect(authorize.origin + authorize.pathname).toBe(`${HOST}/authorize`);
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: `${ORIGIN}/api/one/connections/oauth/callback`,
      code_challenge_method: "S256",
      resource: `${HOST}/mcp`,
    });
    const [pending] = await rows<{ payload: string; user_id: string }>(
      testDb,
      `SELECT payload, user_id FROM one_oauth_states WHERE state = $1`,
      [state],
    );
    expect(pending.user_id).toBe("alice");
    expect(pending.payload).toMatch(/^enc:v1:/);
    const { verifier } = JSON.parse(decryptSecret(pending.payload)) as { verifier: string };
    expect(authorize.toString()).not.toContain(verifier);

    // Someone else's session cannot finish this sign-in, and trying does not use it up.
    await expect(finishSignIn("bob", { state, code: "code-1" })).rejects.toMatchObject({
      code: "invalid_request",
    });

    const connection = await finishSignIn("alice", { state, code: "code-1" });

    expect(connection).toMatchObject({ id: added.connection.id, signedIn: true, lastError: null });
    expect(server.tokenRequests[0].get("code_verifier")).toBe(verifier);
    expect(server.tokenRequests[0].get("redirect_uri")).toBe(
      `${ORIGIN}/api/one/connections/oauth/callback`,
    );
    const [row] = await rows<{ oauth: string }>(testDb, `SELECT oauth FROM one_connections`);
    expect(row.oauth).toMatch(/^enc:v1:/);
    expect(row.oauth).not.toContain("at-1");
    expect(JSON.parse(decryptSecret(row.oauth))).toMatchObject({
      accessToken: "at-1",
      refreshToken: "rt-1",
      clientId: "client-1",
    });
    expect(JSON.stringify(await listConnections("alice"))).not.toContain("at-1");
    // A state answers one callback.
    await expect(finishSignIn("alice", { state, code: "code-1" })).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(await rows(testDb, `SELECT 1 FROM one_oauth_states`)).toEqual([]);
  });

  test("a code the server refuses leaves the connection signed out", async () => {
    const server = stubServer();
    const { state } = await connect(server);

    await expect(finishSignIn("alice", { state, code: "wrong" })).rejects.toMatchObject({
      code: "connection_failed",
    });
    expect(await listConnections("alice")).toMatchObject([{ signedIn: false }]);
  });

  test("an expired sign-in is refused", async () => {
    const server = stubServer();
    const { state } = await connect(server);
    await testDb.pglite.query(
      `UPDATE one_oauth_states SET expires_at = now() - interval '1 minute'`,
    );

    await expect(finishSignIn("alice", { state, code: "code-1" })).rejects.toThrow("expired");
  });

  test("signing in again reuses the registered client", async () => {
    const server = stubServer();
    const { added } = await connect(server);

    const again = await startSignIn("alice", added.connection.id, ORIGIN);

    expect(new URL(again.authorizeUrl).searchParams.get("client_id")).toBe("client-1");
    expect(server.registrations).toBe(1);
    await expect(startSignIn("bob", added.connection.id, ORIGIN)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("a connected app", () => {
  async function signedIn() {
    const server = stubServer();
    const { added, state } = await connect(server);
    await finishSignIn("alice", { state, code: "code-1" });
    return { server, id: added.connection.id };
  }

  test("lists its tools from an event stream and calls them", async () => {
    const { server, id } = await signedIn();

    expect(await listConnectionTools("alice", id)).toEqual([
      { name: "search", title: "Search", description: "Search pages", readOnly: true },
      { name: "create_page", title: null, description: "Create a page", readOnly: false },
    ]);
    expect(await listApps("alice")).toMatchObject([
      { app: "Acme", tools: [{ name: "search", readOnly: true }, { name: "create_page" }] },
    ]);
    // The app is addressed by name, ignoring case.
    expect(
      await callApp("alice", { app: "acme", tool: "search", arguments: { q: "roadmap" } }),
    ).toBe("Found: Roadmap");
    expect(server.calls.filter((call) => call.method === "initialize")).toHaveLength(1);
    expect(server.calls.at(-1)).toMatchObject({
      method: "tools/call",
      params: { name: "search", arguments: { q: "roadmap" } },
    });
    // A tool that fails is the tool's error, not a broken connection.
    await expect(
      callApp("alice", { app: "Acme", tool: "create_page", arguments: {} }),
    ).rejects.toThrow("No permission");
    expect(await listConnections("alice")).toMatchObject([{ lastError: null }]);
    // Another account has no such app.
    await expect(
      callApp("bob", { app: "Acme", tool: "search", arguments: {} }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  test("read-only and always-allowed tools run without approval; the rest ask or are refused", async () => {
    const { id } = await signedIn();
    const watched = toolApproval({ userId: "alice", background: false });
    const background = toolApproval({ userId: "alice", background: true });

    expect(await watched.callApp({ app: "Acme", tool: "search" })).toBe("not-applicable");
    expect(await watched.callApp({ app: "Acme", tool: "create_page" })).toBe("user-approval");
    expect(await watched.callApp({ app: "Acme", tool: "unknown" })).toBe("user-approval");
    expect(await watched.callApp({ app: "Nope", tool: "search" })).toBe("user-approval");
    expect(await background.callApp({ app: "Acme", tool: "search" })).toBe("not-applicable");
    expect(await background.callApp({ app: "Acme", tool: "create_page" })).toMatchObject({
      type: "denied",
    });

    const updated = await updateConnection("alice", id, {
      alwaysAllow: { create_page: true, search: false },
    });
    expect(updated.alwaysAllow).toEqual({ create_page: true });
    expect(await appCallPreapproved("alice", "Acme", "create_page")).toBe(true);
    expect(await background.callApp({ app: "Acme", tool: "create_page" })).toBe("not-applicable");
    // Bob allowing nothing of his own changes nothing for him.
    expect(await appCallPreapproved("bob", "Acme", "create_page")).toBe(false);
  });

  test("an expired access token is refreshed once and the new tokens are stored", async () => {
    const { server, id } = await signedIn();
    // The server stops accepting the first token, as after its expiry.
    server.accessToken = "revoked-until-refresh";

    expect(await callApp("alice", { app: "Acme", tool: "search", arguments: {} })).toBe(
      "Found: Roadmap",
    );

    expect(
      server.tokenRequests.filter((body) => body.get("grant_type") === "refresh_token"),
    ).toHaveLength(1);
    const [row] = await rows<{ oauth: string }>(
      testDb,
      `SELECT oauth FROM one_connections WHERE id = $1`,
      [id],
    );
    expect(JSON.parse(decryptSecret(row.oauth))).toMatchObject({
      accessToken: "at-2",
      refreshToken: "rt-2",
    });
  });

  test("a grant the server revoked asks the person to sign in again", async () => {
    const { server } = await signedIn();
    server.accessToken = "revoked";
    await testDb.pglite.query(`UPDATE one_connections SET oauth = $1`, [
      encryptSecret(
        JSON.stringify({
          resource: `${HOST}/mcp`,
          tokenEndpoint: `${HOST}/token`,
          authorizationEndpoint: `${HOST}/authorize`,
          clientId: "client-1",
          tokenAuthMethod: "none",
          redirectUri: `${ORIGIN}/api/one/connections/oauth/callback`,
          accessToken: "old",
          refreshToken: "rt-revoked",
        }),
      ),
    ]);

    await expect(
      callApp("alice", { app: "Acme", tool: "search", arguments: {} }),
    ).rejects.toMatchObject({ code: "connection_failed" });
    expect(await listConnections("alice")).toMatchObject([
      { signedIn: false, lastError: expect.stringContaining("sign in again") },
    ]);
  });

  test("a disabled app is not offered and a removed one is gone", async () => {
    const { id } = await signedIn();

    await updateConnection("alice", id, { enabled: false });
    expect(await listApps("alice")).toEqual([]);
    await expect(
      callApp("alice", { app: "Acme", tool: "search", arguments: {} }),
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(removeConnection("bob", id)).rejects.toMatchObject({ code: "not_found" });
    await removeConnection("alice", id);
    expect(await listConnections("alice")).toEqual([]);
  });

  test("names are unique per account, ignoring case", async () => {
    await signedIn();
    await expect(
      addConnection("alice", { name: "ACME", url: `${HOST}/other`, secret: "x" }, ORIGIN),
    ).rejects.toMatchObject({ code: "invalid_connection" });
    await expect(
      addConnection("bob", { name: "Acme", url: `${HOST}/other`, secret: "x" }, ORIGIN),
    ).resolves.toMatchObject({ connection: { name: "Acme" } });
  });
});
