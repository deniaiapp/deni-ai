import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installStaleDeploymentReload,
  isStaleDeploymentError,
  isStaleDeploymentReloadStarted,
  resetBrowserCachesAndReload,
} from "./stale-deployment";

describe("isStaleDeploymentError", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://deniai.app/assets/chat-abc123.js",
    "error loading dynamically imported module: https://deniai.app/assets/chat-abc123.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/chat-abc123.css",
  ])("matches stale chunk errors: %s", (message) => {
    expect(isStaleDeploymentError(new TypeError(message))).toBe(true);
  });

  it("ignores unrelated errors and non-errors", () => {
    expect(isStaleDeploymentError(new TypeError("Cannot read properties of undefined"))).toBe(
      false,
    );
    expect(isStaleDeploymentError("Importing a module script failed.")).toBe(false);
  });
});

describe("installStaleDeploymentReload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setup() {
    const reload = vi.fn();
    const target = Object.assign(new EventTarget(), { location: { reload } });
    const storage = new Map<string, string>();
    vi.stubGlobal("window", target);
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    installStaleDeploymentReload();
    const fire = () => {
      const event = new Event("vite:preloadError", { cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    return { reload, fire };
  }

  it("reloads, then resets the browser caches, then lets the error through", async () => {
    const { reload, fire } = setup();
    expect(isStaleDeploymentReloadStarted()).toBe(false);
    expect(fire().defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    // dynamic() reads this to wait for the reload instead of crashing on the empty import.
    expect(isStaleDeploymentReloadStarted()).toBe(true);
    // A second failure right after the reload: the browser's own copy is broken.
    expect(fire().defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    // A third failure is a real error: let it through.
    expect(fire().defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe("resetBrowserCachesAndReload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setup() {
    const reload = vi.fn();
    const unregister = vi.fn(async () => true);
    const deleted: string[] = [];
    const fetched: Array<[string, RequestInit | undefined]> = [];
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      location: { reload, href: "https://deniai.app/chat", origin: "https://deniai.app" },
    });
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistrations: async () => [{ unregister }] },
    });
    vi.stubGlobal("caches", {
      keys: async () => ["deni-ai-v8-static-v1", "deni-ai-v8-pages-v1"],
      delete: async (key: string) => deleted.push(key) > 0,
    });
    vi.stubGlobal("performance", {
      getEntriesByType: () => [
        { name: "https://deniai.app/assets/chat-abc123.js" },
        { name: "https://deniai.app/api/trpc/usage" },
        { name: "https://js.stripe.com/assets/v3.js" },
      ],
    });
    vi.stubGlobal("document", {
      querySelectorAll: () => [
        { getAttribute: (name: string) => (name === "href" ? "/assets/main-def456.js" : null) },
        { getAttribute: (name: string) => (name === "src" ? "/assets/chat-abc123.js" : null) },
      ],
    });
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      fetched.push([url, init]);
      throw new TypeError("Load failed");
    });
    return { reload, unregister, deleted, fetched };
  }

  it("drops the service worker and caches, refetches build files, then reloads", async () => {
    const { reload, unregister, deleted, fetched } = setup();
    expect(resetBrowserCachesAndReload()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(deleted).toEqual(["deni-ai-v8-static-v1", "deni-ai-v8-pages-v1"]);
    // Same-origin build files only, each once, bypassing the HTTP cache.
    expect(fetched).toEqual([
      ["https://deniai.app/assets/chat-abc123.js", { cache: "reload" }],
      ["https://deniai.app/assets/main-def456.js", { cache: "reload" }],
    ]);
  });

  it("runs once per guard window unless forced", async () => {
    const { reload } = setup();
    expect(resetBrowserCachesAndReload()).toBe(true);
    expect(resetBrowserCachesAndReload()).toBe(false);
    expect(resetBrowserCachesAndReload({ force: true })).toBe(true);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });
});
