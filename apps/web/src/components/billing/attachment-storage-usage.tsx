import { useExtracted } from "use-intl";
import { formatStorageBytes } from "@/lib/attachment-quota";
import { useTRPC } from "@/lib/trpc/react";
import { Progress } from "@deniai/ui/components/progress";
import { useQuery } from "@tanstack/react-query";

/** Attachment storage counted against the plan quota; hidden when storage is not configured. */
export function AttachmentStorageUsage() {
  const trpc = useTRPC();
  const t = useExtracted();
  const { data } = useQuery(
    trpc.attachments.storageUsage.queryOptions(undefined, { staleTime: 60_000 }),
  );
  if (!data) return null;

  const percent = data.limitBytes > 0 ? Math.min((data.usedBytes / data.limitBytes) * 100, 100) : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>{t("Attachment storage")}</span>
        <span className="text-muted-foreground">
          {t("{used} of {limit}", {
            used: formatStorageBytes(data.usedBytes),
            limit: formatStorageBytes(data.limitBytes),
          })}
        </span>
      </div>
      <Progress value={percent} className="h-2" />
    </div>
  );
}
