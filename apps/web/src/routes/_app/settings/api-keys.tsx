import { createFileRoute } from "@tanstack/react-router";
import type { inferRouterOutputs } from "@trpc/server";
import { BookOpen, Check, Code2, Copy, Key, Laptop, Plus, Trash2 } from "lucide-react";
import { useExtracted, useLocale } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { useState } from "react";
import { toast } from "sonner";
import { formatAppDate } from "@/lib/format-date";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@deniai/ui/components/alert-dialog";
import { Button } from "@deniai/ui/components/button";
import { SettingsPageShell } from "@/components/settings-page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@deniai/ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@deniai/ui/components/dialog";
import { Input } from "@deniai/ui/components/input";
import { Label } from "@deniai/ui/components/label";
import { Spinner } from "@deniai/ui/components/spinner";
import { authClient } from "@/lib/auth-client";
import { Link } from "@/lib/navigation";
import { supportUrl } from "@/lib/support-url";
import { useTRPC } from "@/lib/trpc/react";
import type { AppRouter } from "@/server/api/root";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

type ApiKeyRow = inferRouterOutputs<AppRouter>["apiKeys"]["list"][number];
/** Manual keys per account (`MAX_API_KEYS` on the server); sign-ins are not counted. */
const MAX_MANUAL_KEYS = 5;

function KeyList({
  keys,
  revokeLabel,
  onRevoke,
}: {
  keys: ApiKeyRow[];
  revokeLabel: string;
  onRevoke: (key: ApiKeyRow) => void;
}) {
  const locale = useLocale();
  const t = useExtracted();
  return (
    <div className="space-y-2">
      {keys.map((k) => (
        <div
          key={k.id}
          className="flex items-center justify-between rounded-xl border border-border p-4"
        >
          <div className="flex-1 min-w-0">
            <span className="font-medium text-sm">{k.name}</span>
            <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
              <code className="font-mono">{k.keyPrefix}••••••••</code>
              <span>
                {t("Created {date}", {
                  date: formatAppDate(k.createdAt, locale),
                })}
              </span>
              <span>
                {k.lastUsedAt
                  ? t("Last used {date}", {
                      date: formatAppDate(k.lastUsedAt, locale),
                    })
                  : t("Never used")}
              </span>
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label={revokeLabel}
            className="text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={() => onRevoke(k)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}

export const Route = createFileRoute("/_app/settings/api-keys")({
  component: ApiKeysSettingsPage,
});

function ApiKeysSettingsPage() {
  const trpc = useTRPC();
  const locale = useLocale();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const isAnonymous = Boolean(session?.user?.isAnonymous);

  const keysQuery = useQuery(trpc.apiKeys.list.queryOptions());
  const createMutation = useMutation(
    trpc.apiKeys.create.mutationOptions({
      onSuccess: (data) => {
        queryClient.invalidateQueries(trpc.apiKeys.list.pathFilter());
        setNewKey(data.key);
        toast.success(t("API key created."));
      },
      onError: (error) => {
        toast.error(localizeError(error));
      },
    }),
  );
  const revokeMutation = useMutation(
    trpc.apiKeys.revoke.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.apiKeys.list.pathFilter());
        toast.success(
          revokeTarget?.kind === "device" ? t("App disconnected.") : t("API key revoked."),
        );
        setRevokeTarget(null);
      },
      onError: (error) => {
        toast.error(localizeError(error));
      },
    }),
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);
  const manualKeys = keysQuery.data?.filter((key) => key.kind !== "device") ?? [];
  // Apps that signed in through the browser (device authorization).
  const connectedApps = keysQuery.data?.filter((key) => key.kind === "device") ?? [];

  const handleCreate = () => {
    if (!keyName.trim()) return;
    createMutation.mutate({ name: keyName.trim() });
  };

  const handleCopy = async () => {
    if (!newKey) return;
    await navigator.clipboard.writeText(newKey);
    setCopied(true);
    toast.success(t("Copied!"));
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCloseCreate = () => {
    setCreateOpen(false);
    setKeyName("");
    setNewKey(null);
    setCopied(false);
  };

  return (
    <SettingsPageShell
      title={t("API Keys")}
      actions={
        <>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={supportUrl(locale, "/flixa/external-tools")} />}
          >
            <BookOpen className="size-4" />
            {t("Setup guide")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={supportUrl(locale, "/flixa/api")} />}
          >
            <Code2 className="size-4" />
            {t("API docs")}
          </Button>
        </>
      }
    >
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm font-medium">{t("Your API Keys")}</CardTitle>
          </div>
          <Button
            size="sm"
            onClick={() => setCreateOpen(true)}
            disabled={isAnonymous || manualKeys.length >= MAX_MANUAL_KEYS}
          >
            <Plus className="size-4" />
            {t("Create")}
          </Button>
        </CardHeader>
        <CardContent>
          {isAnonymous ? (
            <div className="text-center py-12 text-muted-foreground">
              <div className="inline-flex items-center justify-center size-10 rounded-xl bg-secondary mb-3">
                <Key className="size-5 text-muted-foreground" />
              </div>
              <p className="font-medium text-sm">{t("Sign in to create API keys.")}</p>
              <p className="text-xs mt-1">
                {t("Guest accounts cannot create API keys or sign in to Flixa.")}
              </p>
            </div>
          ) : keysQuery.isLoading ? (
            <div className="flex justify-center py-12">
              <Spinner className="size-6" />
            </div>
          ) : manualKeys.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <div className="inline-flex items-center justify-center size-10 rounded-xl bg-secondary mb-3">
                <Key className="size-5 text-muted-foreground" />
              </div>
              <p className="font-medium text-sm">{t("No API keys yet.")}</p>
            </div>
          ) : (
            <KeyList keys={manualKeys} revokeLabel={t("Revoke")} onRevoke={setRevokeTarget} />
          )}
        </CardContent>
      </Card>

      {connectedApps.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <Laptop className="size-4 text-muted-foreground" />
              {t("Connected apps")}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {t(
                "Apps you signed in to from your browser, such as Flixa. They don't count toward your API keys.",
              )}
            </p>
          </CardHeader>
          <CardContent>
            <KeyList
              keys={connectedApps}
              revokeLabel={t("Disconnect")}
              onRevoke={setRevokeTarget}
            />
          </CardContent>
        </Card>
      )}

      {/* Create Dialog */}
      <Dialog open={createOpen} onOpenChange={(open) => !open && handleCloseCreate()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{newKey ? t("API Key Created") : t("Create API Key")}</DialogTitle>
            <DialogDescription>
              {newKey
                ? t("Copy this key now. It will not be shown again.")
                : t("Enter a name for this key.")}
            </DialogDescription>
          </DialogHeader>

          {newKey ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-md border bg-muted px-3 py-2 text-sm font-mono break-all">
                  {newKey}
                </code>
                <Button size="icon" variant="outline" onClick={handleCopy}>
                  {copied ? (
                    <Check className="size-4 text-green-600" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="key-name">{t("Key Name")}</Label>
                <Input
                  id="key-name"
                  placeholder={t("e.g. Zed")}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                />
              </div>
            </div>
          )}

          <DialogFooter>
            {newKey ? (
              <Button onClick={handleCloseCreate}>{t("Done")}</Button>
            ) : (
              <Button onClick={handleCreate} disabled={!keyName.trim() || createMutation.isPending}>
                {createMutation.isPending && <Spinner />}
                {t("Create")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke Confirmation */}
      <AlertDialog
        open={!!revokeTarget}
        onOpenChange={(open) => {
          if (revokeMutation.isPending) return;
          if (!open) setRevokeTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {revokeTarget?.kind === "device" ? t("Disconnect this app?") : t("Revoke API key?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {revokeTarget?.kind === "device"
                ? t("The app is signed out right away. To use it again, sign in from the app.")
                : t(
                    "This will immediately invalidate the key. Any applications using it will stop working.",
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeMutation.isPending}>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => revokeTarget && revokeMutation.mutate({ id: revokeTarget.id })}
              disabled={revokeMutation.isPending}
              variant="destructive"
            >
              {revokeMutation.isPending && <Spinner />}
              {revokeTarget?.kind === "device" ? t("Disconnect") : t("Revoke")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPageShell>
  );
}
