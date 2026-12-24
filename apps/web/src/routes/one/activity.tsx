import { createFileRoute } from "@tanstack/react-router";
import { OneActivityPage } from "@/components/one/one-activity-page";

export const Route = createFileRoute("/one/activity")({
  component: OneActivityPage,
});
