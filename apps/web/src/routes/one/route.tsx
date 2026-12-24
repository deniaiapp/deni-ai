import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { OneShell } from "@/components/one/one-shell";
import { RuntimeAppProviders } from "@/components/runtime-app-providers";
import { Spinner } from "@deniai/ui/components/spinner";
import { getAuthState } from "@/lib/session-functions";
import { signInPath } from "@/lib/sign-in-redirect";
import { isAllowedWhileTwoFactorRequired, TWO_FACTOR_SETUP_PATH } from "@/lib/two-factor-policy";

function OneFallback() {
  return (
    <div className="flex min-h-[50vh] flex-1 items-center justify-center">
      <Spinner className="size-5" />
    </div>
  );
}

/**
 * Deni One (`/one/*`): a separate product inside the app, outside the `/_app` layout, so it
 * has its own shell and none of the chat sidebar. The guards repeat `/_app`'s (sign-in,
 * required two-factor); `ONE_ENABLED=false` sends its pages to chat.
 */
export const Route = createFileRoute("/one")({
  beforeLoad: async ({ location }) => {
    const authState = await getAuthState();
    if (!authState.signedIn) {
      throw redirect({ href: signInPath(location.href) });
    }
    if (
      authState.twoFactor.status === "required" &&
      !isAllowedWhileTwoFactorRequired(location.pathname)
    ) {
      throw redirect({
        href: `${TWO_FACTOR_SETUP_PATH}?redirectTo=${encodeURIComponent(location.href)}`,
      });
    }
    if (!authState.oneEnabled) {
      throw redirect({ href: "/chat" });
    }
    return { authState };
  },
  head: () => ({ meta: [{ title: "Deni One" }] }),
  pendingComponent: OneFallback,
  component: OneLayout,
});

function OneLayout() {
  return (
    <RuntimeAppProviders>
      <OneShell>
        <Outlet />
      </OneShell>
    </RuntimeAppProviders>
  );
}
