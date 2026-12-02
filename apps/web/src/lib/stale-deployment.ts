/**
 * Errors thrown when a tab opened before a redeploy requests chunks or module
 * factories that no longer exist on the server. A full reload fixes them, unless
 * the browser's own stored copy is what is broken (see resetBrowserCachesAndReload).
 */
const STALE_DEPLOYMENT_PATTERNS = [
  // Chromium, Firefox and Safari wording for a failed dynamic import().
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
];

const RELOAD_GUARD_KEY = "deni-ai:stale-deployment-reload";
/** Skip auto-reload if one already happened recently, so a real bug cannot loop. */
const RELOAD_GUARD_MS = 60_000;

const CACHE_RESET_GUARD_KEY = "deni-ai:stale-deployment-cache-reset";
/** Longer than the reload guard: the reset is the last automatic attempt. */
const CACHE_RESET_GUARD_MS = 10 * 60_000;
/** The page reloads after this long even if the browser never settles a cleanup step. */
const CACHE_RESET_TIMEOUT_MS = 5_000;

const BUILD_ASSET_PREFIX = "/assets/";

let reloadStarted = false;

/** True once this page has started a stale-deployment reload. */
export function isStaleDeploymentReloadStarted(): boolean {
  return reloadStarted;
}

export function isStaleDeploymentError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const text = `${error.name}: ${error.message}`;
  return STALE_DEPLOYMENT_PATTERNS.some((pattern) => pattern.test(text));
}

/** True at most once per window; false when sessionStorage cannot record the attempt. */
function claimAttempt(key: string, windowMs: number): boolean {
  try {
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < windowMs) {
      return false;
    }
    sessionStorage.setItem(key, String(Date.now()));
    return true;
  } catch {
    // Storage unavailable (private mode, blocked): reloading without a guard could loop.
    return false;
  }
}

/** Reloads the page once per guard window. Returns true when a reload was started. */
export function reloadForStaleDeployment(): boolean {
  if (!claimAttempt(RELOAD_GUARD_KEY, RELOAD_GUARD_MS)) {
    return false;
  }
  reloadStarted = true;
  window.location.reload();
  return true;
}

async function unregisterServiceWorkers() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
}

async function deleteCacheStorage() {
  if (typeof caches === "undefined") return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}

/** Same-origin build files this page has requested or references, failed requests included. */
function buildAssetUrls(): string[] {
  const candidates: string[] = [];
  if (typeof performance !== "undefined") {
    for (const entry of performance.getEntriesByType("resource")) candidates.push(entry.name);
  }
  if (typeof document !== "undefined") {
    for (const element of document.querySelectorAll("script[src], link[href]")) {
      const url = element.getAttribute("src") ?? element.getAttribute("href");
      if (url) candidates.push(url);
    }
  }
  const urls = new Set<string>();
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, window.location.href);
      if (url.origin === window.location.origin && url.pathname.startsWith(BUILD_ASSET_PREFIX)) {
        urls.add(url.href);
      }
    } catch {
      // Not a URL this page can resolve.
    }
  }
  return [...urls];
}

/**
 * Build files are served as immutable, so a reload never revalidates them: a bad
 * copy in the HTTP cache keeps failing. `cache: "reload"` replaces the stored copy.
 */
async function refetchBuildAssets() {
  await Promise.allSettled(buildAssetUrls().map((url) => fetch(url, { cache: "reload" })));
}

/**
 * For a browser whose own stored copy of the app is broken (service worker, Cache
 * Storage or HTTP cache), where a reload keeps loading the same failing chunk: the
 * app opens in a private window but not in the normal one. Unregisters the service
 * workers, deletes Cache Storage, refetches the build files, then reloads.
 *
 * Runs once per guard window unless `force` is set (a button the user pressed cannot
 * loop). Returns true when the reset was started.
 */
export function resetBrowserCachesAndReload({ force = false } = {}): boolean {
  if (!force && !claimAttempt(CACHE_RESET_GUARD_KEY, CACHE_RESET_GUARD_MS)) {
    return false;
  }
  reloadStarted = true;
  const reload = () => window.location.reload();
  const cleanup = Promise.allSettled([
    unregisterServiceWorkers(),
    deleteCacheStorage(),
    refetchBuildAssets(),
  ]);
  const timeout = new Promise((resolve) => setTimeout(resolve, CACHE_RESET_TIMEOUT_MS));
  void Promise.race([cleanup, timeout]).then(reload, reload);
  return true;
}

/**
 * A reload first; when the chunk still fails right after it, the reset above.
 * Returns false once both were tried, so the error surfaces and is reported.
 */
export function recoverFromStaleDeployment(): boolean {
  return reloadForStaleDeployment() || resetBrowserCachesAndReload();
}

/**
 * Vite fires `vite:preloadError` when a lazily loaded route chunk (or its CSS) can no
 * longer be fetched, typically because a redeploy removed it. Recover instead of
 * letting the import throw into an error page and an error report.
 */
export function installStaleDeploymentReload() {
  window.addEventListener("vite:preloadError", (event) => {
    if (recoverFromStaleDeployment()) event.preventDefault();
  });
}
