import { createFileRoute } from "@tanstack/react-router";
import { OneSettingsPage } from "@/components/one/one-settings-page";

export const Route = createFileRoute("/one/settings")({
  component: OneSettingsPage,
});
