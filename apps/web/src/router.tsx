import { createRouter } from "@tanstack/react-router";
import { Spinner } from "@deniai/ui/components/spinner";
import { getSentryOptions, loadSentry, sentryIntegrations } from "@/lib/sentry-options";
import { toAppLocale } from "@/i18n/locale";
import { loadMessages } from "@/i18n/messages";
import { defaultLocale } from "@deniai/i18n/locales";
import { routeTree } from "./routeTree.gen";
import { installStaleDeploymentReload } from "@/lib/stale-deployment";

/**
 * Search params stay plain strings, as with URLSearchParams: no JSON coercion of
 * values like `?page=2`, and hrefs built by hand round-trip unchanged.
 */
function parseSearch(searchStr: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(searchStr));
}

function stringifySearch(search: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== null) {
      params.append(key, String(value));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** Shown while a route loader runs (the old `loading.tsx` fallback). */
function DefaultPending() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <Spinner className="size-5" />
    </div>
  );
}

let sentryInitialized = false;

/** Runs `task` once the page has loaded and the main thread is idle. */
function afterPageLoad(task: () => void) {
  const schedule = () =>
    "requestIdleCallback" in window
      ? requestIdleCallback(task, { timeout: 2000 })
      : setTimeout(task, 0);
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}

export function getRouter() {
  const router = createRouter({
    routeTree,
    parseSearch,
    stringifySearch,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPendingComponent: DefaultPending,
    // The server rendered with this locale's catalog but did not send it; load it (a
    // cacheable chunk) before hydration so the first render matches.
    hydrate: async () => {
      const locale = toAppLocale(document.documentElement.lang) ?? defaultLocale;
      await loadMessages(locale).catch((error) => {
        console.error("Failed to load the message catalog", error);
      });
    },
  });

  if (!router.isServer && !sentryInitialized) {
    sentryInitialized = true;
    installStaleDeploymentReload();
    // Loaded only when enabled, after the page has loaded so the SDK never
    // competes with the first render (errors before that are not reported).
    afterPageLoad(() => {
      void loadSentry().then((Sentry) =>
        Sentry?.init({
          ...getSentryOptions(),
          integrations: [
            ...sentryIntegrations(Sentry),
            Sentry.tanstackRouterBrowserTracingIntegration(router),
          ],
        }),
      );
    });
  }

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
