import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Code2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { Link, useSearchParams } from "@/lib/navigation";
import { useExtracted } from "use-intl";
import { useState } from "react";
import { Button } from "@deniai/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@deniai/ui/components/card";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { authClient } from "@/lib/auth-client";
import { useTRPC } from "@/lib/trpc/react";
import { signInPath } from "@/lib/sign-in-redirect";
import { useQuery } from "@tanstack/react-query";

type Status = "idle" | "success" | "error";

type ApproveResult = { type: "success" } | { type: "error"; message: string };

// Extracted to a plain (non-component, non-hook) helper so the React Compiler
// doesn't need to lower the try/catch/finally/throw control flow here.
async function approveDeviceAuth(code: string): Promise<ApproveResult> {
  try {
    const res = await fetch("/api/device-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve", userCode: code }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error || "Failed to approve");
    }
    return { type: "success" };
  } catch (err) {
    return { type: "error", message: err instanceof Error ? err.message : "Unknown error" };
  }
}

export const Route = createFileRoute("/_app/flixa/authorize")({
  component: FlixaAuthorizeContent,
});

function FlixaAuthorizeContent() {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const searchParams = useSearchParams();
  const code = searchParams.get("code");
  const { data: session } = authClient.useSession();
  const isAnonymous = Boolean(session?.user?.isAnonymous);
  const [status, setStatus] = useState<Status>("idle");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // Flixa App, CLI, VS Code and Zed all sign in here: name the one that asked.
  const clientQuery = useQuery(
    trpc.apiKeys.signInClient.queryOptions(
      { userCode: code ?? "" },
      { enabled: Boolean(code) && Boolean(session) && !isAnonymous, retry: false },
    ),
  );
  const appName = clientQuery.data?.name ?? "Flixa";

  const handleApprove = async () => {
    if (!code) return;
    setIsSubmitting(true);
    setErrorMessage("");
    const result = await approveDeviceAuth(code);
    if (result.type === "error") {
      setErrorMessage(localizeError(result.message));
      setStatus("error");
    } else {
      setStatus("success");
    }
    setIsSubmitting(false);
  };

  if (isAnonymous) {
    // Come back to this approval (with its device code) after signing in.
    const signInHref = signInPath(
      code ? `/flixa/authorize?${new URLSearchParams({ code }).toString()}` : "/flixa/authorize",
    );
    return (
      <div className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-destructive/10">
              <XCircle className="size-6 text-destructive" />
            </div>
            <CardTitle>{t("Sign in required")}</CardTitle>
            <CardDescription>
              {t(
                "Guest accounts cannot approve Flixa sign-ins. Please sign in with a permanent account to continue.",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button render={<Link href={signInHref} />} nativeButton={false}>
              {t("Log in")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!code) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-destructive/10">
              <XCircle className="size-6 text-destructive" />
            </div>
            <CardTitle>{t("Invalid Request")}</CardTitle>
            <CardDescription>
              {t("No authorization code was provided. Start the sign-in again from Flixa.")}
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (status === "success") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-green-500/10">
              <CheckCircle2 className="size-6 text-green-500" />
            </div>
            <CardTitle>{t("Sign-in approved")}</CardTitle>
            <CardDescription>
              {t(
                "You can close this page and return to {app}. It finishes signing in automatically.",
                { app: appName },
              )}
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-destructive/10">
              <XCircle className="size-6 text-destructive" />
            </div>
            <CardTitle>{t("Authorization Failed")}</CardTitle>
            <CardDescription>{errorMessage}</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button variant="outline" onClick={() => setStatus("idle")}>
              {t("Try Again")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (clientQuery.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-secondary">
            <ShieldCheck className="size-6 text-foreground" />
          </div>
          <CardTitle>{t("Approve sign-in to {app}", { app: appName })}</CardTitle>
          <CardDescription>
            {t(
              "{app} is requesting access to your Deni AI account. Check that the code below matches the one shown in {app}.",
              { app: appName },
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* The code is the thing to compare with the app: set it like a ticket. */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
              {t("Confirmation Code")}
            </p>
            <div className="flex items-center gap-1.5">
              <Code2 aria-hidden="true" className="size-5 text-muted-foreground" />
              <span className="font-mono text-3xl font-bold tracking-[0.2em] text-foreground">
                {code}
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Button onClick={() => handleApprove()} disabled={isSubmitting} className="w-full">
              {isSubmitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t("Approving...")}
                </>
              ) : (
                <>
                  <ShieldCheck className="size-4" />
                  {t("Approve")}
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
