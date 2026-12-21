import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, FileJson, Upload } from "lucide-react";
import { useExtracted } from "use-intl";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { type ChangeEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@deniai/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@deniai/ui/components/card";
import { SettingsPageShell } from "@/components/settings-page-shell";
import { Spinner } from "@deniai/ui/components/spinner";
import { useTRPC } from "@/lib/trpc/react";
import { useQueryClient, useMutation } from "@tanstack/react-query";

export const Route = createFileRoute("/_app/settings/import")({
  component: ImportSettingsPage,
});

type ImportResult = {
  success: boolean;
  importedChats: number;
  importedMessages: number;
  warnings: string[];
  /** Attached files replaced by a notice: another account's, or deleted. */
  omittedAttachments: number;
};

/**
 * Warnings come from src/lib/migration.ts in English (the API returns them as
 * is), so the known shapes are translated here. Unknown ones show unchanged.
 */
function useImportWarningText() {
  const t = useExtracted();

  return (warning: string): string => {
    if (warning === "no conversations found in payload") {
      return t("No conversations were found in the file.");
    }
    if (warning === "payload array is empty") return t("The file contains an empty list.");

    const conversationMatch = /^conversation (\d+): (.+)$/.exec(warning);
    if (!conversationMatch) return warning;
    const [, conversation, detail] = conversationMatch;

    if (detail === "no usable messages found") {
      return t("Conversation {conversation}: no messages could be imported.", { conversation });
    }
    if (detail.startsWith("failed to parse")) {
      return t("Conversation {conversation}: the data couldn't be read.", { conversation });
    }
    const messageMatch = /^message (\d+) (is not recognized|has no usable parts)$/.exec(detail);
    if (messageMatch) {
      const [, message, reason] = messageMatch;
      return reason === "is not recognized"
        ? t("Conversation {conversation}: message {message} wasn't recognized.", {
            conversation,
            message,
          })
        : t("Conversation {conversation}: message {message} has no content to import.", {
            conversation,
            message,
          });
    }
    return warning;
  };
}

function ImportSettingsPage() {
  const trpc = useTRPC();
  const t = useExtracted();
  const localizeError = useLocalizeError();
  const warningText = useImportWarningText();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isReading, setIsReading] = useState(false);
  const [lastResult, setLastResult] = useState<ImportResult | null>(null);

  const importMutation = useMutation(
    trpc.migration.import.mutationOptions({
      onSuccess: (result) => {
        setLastResult(result);
        if (result.success) {
          toast.success(
            t("Imported {chats, number} chats ({messages, number} messages).", {
              chats: result.importedChats,
              messages: result.importedMessages,
            }),
          );
          queryClient.invalidateQueries(trpc.chat.pathFilter());
        } else {
          toast.error(t("No conversations found to import."));
        }
      },
      onError: (error) => {
        setLastResult(null);
        toast.error(localizeError(error, t("Import failed.")));
      },
    }),
  );

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    setIsReading(true);
    setLastResult(null);

    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      importMutation.mutate({ payload });
    } catch {
      toast.error(t("That file isn't valid JSON."));
    }
    setIsReading(false);
  };

  const isBusy = isReading || importMutation.isPending;

  return (
    <SettingsPageShell
      title={t("Import")}
      description={t("Import conversations from other AI apps or a Deni AI export.")}
    >
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{t("Import conversations")}</CardTitle>
          <CardDescription>
            {t(
              'Upload the "conversations.json" file from a ChatGPT or Claude export, or a Deni AI export file. Only the latest branch of each conversation is imported, and attached files are left out.',
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleFileChange}
          />
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border p-8 text-center">
            <div className="inline-flex items-center justify-center size-10 rounded-xl bg-secondary">
              <FileJson className="size-5 text-muted-foreground" />
            </div>
            <div>
              <p className="font-medium text-sm">{t("Select an export file to import")}</p>
              <p className="text-xs text-muted-foreground mt-1">{t("JSON files up to 25 MB.")}</p>
            </div>
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={isBusy}
              className="gap-2"
            >
              {isBusy ? <Spinner className="size-4" /> : <Upload className="size-4" />}
              {t("Choose file")}
            </Button>
          </div>

          {lastResult ? (
            <div className="rounded-xl border border-border p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                {lastResult.success ? (
                  <>
                    <CheckCircle2 className="size-4 text-green-600" />
                    {t("Imported {chats, number} chats ({messages, number} messages).", {
                      chats: lastResult.importedChats,
                      messages: lastResult.importedMessages,
                    })}
                  </>
                ) : (
                  <>
                    <AlertTriangle className="size-4 text-amber-600" />
                    {t("No conversations found to import.")}
                  </>
                )}
              </div>
              {lastResult.omittedAttachments > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "{count, plural, one {# attached file could not be imported: it belongs to another account or no longer exists.} other {# attached files could not be imported: they belong to another account or no longer exist.}}",
                    { count: lastResult.omittedAttachments },
                  )}
                </p>
              ) : null}
              {lastResult.warnings.length > 0 ? (
                <div className="text-xs text-muted-foreground space-y-1">
                  <p className="font-medium">
                    {t("{count, plural, one {# warning} other {# warnings}}", {
                      count: lastResult.warnings.length,
                    })}
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 max-h-40 overflow-y-auto">
                    {lastResult.warnings.slice(0, 50).map((warning) => (
                      <li key={warning}>{warningText(warning)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </SettingsPageShell>
  );
}
