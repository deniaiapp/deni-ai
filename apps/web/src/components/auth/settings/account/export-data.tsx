import { Download, FileJson, RotateCcw } from "lucide-react";
import { useExtracted, useLocale } from "use-intl";
import { toast } from "sonner";
import { Button } from "@deniai/ui/components/button";
import { Card, CardContent } from "@deniai/ui/components/card";
import { Spinner } from "@deniai/ui/components/spinner";
import { useLocalizeError } from "@/hooks/use-localize-error";
import { triggerDownload } from "@/lib/chat-export";
import { formatAppDate } from "@/lib/format-date";
import { useTRPC } from "@/lib/trpc/react";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

/** How often the status is refetched while an export is being built. */
const EXPORT_POLL_INTERVAL_MS = 4000;

const KIB = 1024;
const MIB = 1024 * KIB;

function formatExportSize(bytes: number, locale: string) {
  const [value, unit] = bytes >= MIB ? [bytes / MIB, "megabyte"] : [bytes / KIB, "kilobyte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    maximumFractionDigits: 1,
  }).format(Math.max(value, 0.1));
}

export function ExportData() {
  const trpc = useTRPC();
  const t = useExtracted();
  const locale = useLocale();
  const localizeError = useLocalizeError();
  const queryClient = useQueryClient();
  const statusQuery = useQuery(
    trpc.account.exportStatus.queryOptions(undefined, {
      // Only while the export is being built: stops once it is ready or failed.
      refetchInterval: (query) =>
        query.state.data?.status === "pending" ? EXPORT_POLL_INTERVAL_MS : false,
    }),
  );
  const latest = statusQuery.data ?? null;

  const requestExport = useMutation(
    trpc.account.requestExport.mutationOptions({
      onSuccess: (result) => {
        if (result.mode === "download") {
          triggerDownload(
            JSON.stringify(result.payload, null, 2),
            result.fileName,
            "application/json",
          );
          toast.success(t("Your data export has been downloaded."));
          return;
        }
        // Shows the pending state (and starts polling) right away.
        queryClient.setQueryData(trpc.account.exportStatus.queryKey(), result.export);
      },
      onError: (error) => {
        toast.error(localizeError(error, t("Failed to export account data.")));
        void queryClient.invalidateQueries(trpc.account.exportStatus.pathFilter());
      },
    }),
  );

  const downloadExport = useMutation(
    trpc.account.exportDownloadUrl.mutationOptions({
      // The file is served as a download, so the page stays open.
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => {
        toast.error(localizeError(error, t("Failed to download the export.")));
        void queryClient.invalidateQueries(trpc.account.exportStatus.pathFilter());
      },
    }),
  );

  const isBuilding = latest?.status === "pending";
  const isRequesting = requestExport.isPending || isBuilding;

  let statusText: string | null = null;
  if (latest?.status === "pending") {
    statusText = t("Preparing your export. This can take a few minutes; you can leave this page.");
  } else if (latest?.status === "ready" && latest.expiresAt) {
    statusText = t("Your export ({size}) is ready. Download it before {date}.", {
      size: formatExportSize(latest.sizeBytes ?? 0, locale),
      date: formatAppDate(latest.expiresAt, locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }),
    });
  } else if (latest?.status === "failed") {
    statusText = t("Your last export failed. Please try again.");
  } else if (latest?.status === "expired") {
    statusText = t("Your last export has expired. Export again to download your data.");
  }

  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold">{t("Download your data")}</h2>
      <Card>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-medium">{t("Account export")}</p>
            <p className="text-xs text-muted-foreground">
              {t(
                "Download a JSON copy of your profile, chats, memories, projects, and security activity. Secrets such as passwords and API keys are not included.",
              )}
            </p>
            {statusText && (
              <p
                role="status"
                className={
                  latest?.status === "failed"
                    ? "text-xs text-destructive"
                    : "text-xs text-muted-foreground"
                }
              >
                {statusText}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {latest?.status === "ready" && (
              <Button
                type="button"
                disabled={downloadExport.isPending}
                onClick={() => downloadExport.mutate({ id: latest.id })}
              >
                {downloadExport.isPending ? <Spinner /> : <Download className="size-4" />}
                {t("Download")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={isRequesting}
              onClick={() => requestExport.mutate()}
            >
              {isRequesting ? (
                <Spinner />
              ) : latest?.status === "failed" ? (
                <RotateCcw className="size-4" />
              ) : (
                <FileJson className="size-4" />
              )}
              {latest?.status === "failed"
                ? t("Try again")
                : latest?.status === "ready" || latest?.status === "expired"
                  ? t("Export again")
                  : t("Export JSON")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
