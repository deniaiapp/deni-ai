import { Zap } from "lucide-react";
import { useExtracted } from "use-intl";
import { Badge } from "@deniai/ui/components/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@deniai/ui/components/card";
import { Label } from "@deniai/ui/components/label";
import { Switch } from "@deniai/ui/components/switch";
import { MaxModeCreditsPanel, type MaxModeCreditSummaryData } from "./max-mode-credits-panel";

type MaxModeData = {
  eligible: boolean;
  enabled: boolean;
  isTeam: boolean;
  canManage: boolean;
  credits: MaxModeCreditSummaryData | null;
};

/**
 * Max Mode credits are no longer sold. The card is rendered only for an owner with
 * unexpired credits left (`hasMaxModeCredits`): the balance and the on/off switch.
 */
export function BillingMaxModeCard({
  data,
  onToggle,
  isToggling,
}: {
  data: MaxModeData;
  onToggle: (enabled: boolean) => void;
  isToggling: boolean;
}) {
  const t = useExtracted();

  return (
    <Card className="border-border/80">
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Zap className="size-4 text-muted-foreground" />
            <CardTitle className="text-sm font-medium">{t("Max Mode")}</CardTitle>
            {data.enabled && <Badge variant="secondary">{t("Active")}</Badge>}
          </div>
          <CardDescription>
            {data.isTeam
              ? t(
                  "Max Mode credits are no longer sold. Your team's remaining credits keep working past the plan's limits until they expire.",
                )
              : t(
                  "Max Mode credits are no longer sold. Your remaining credits keep working past your plan's limits until they expire. For more usage every month, choose the Max plan.",
                )}
          </CardDescription>
        </div>
        {data.canManage && (
          <div className="flex items-center gap-2">
            <Label htmlFor="max-mode-toggle" className="text-sm text-muted-foreground">
              {data.enabled ? t("Enabled") : t("Disabled")}
            </Label>
            <Switch
              id="max-mode-toggle"
              checked={data.enabled}
              onCheckedChange={onToggle}
              disabled={isToggling || (!data.enabled && !data.eligible)}
            />
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {data.isTeam && !data.canManage && (
          <p className="text-sm text-muted-foreground">
            {t("Your team owner manages the team's Max Mode credits.")}
          </p>
        )}
        <MaxModeCreditsPanel credits={data.credits} />
      </CardContent>
    </Card>
  );
}
