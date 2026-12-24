import { createFileRoute } from "@tanstack/react-router";
import { OneAppsPage } from "@/components/one/one-apps-page";

export const Route = createFileRoute("/one/apps")({
  component: OneAppsPage,
});
