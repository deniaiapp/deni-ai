import { createFileRoute } from "@tanstack/react-router";
import { OneSchedulesPage } from "@/components/one/one-schedules-page";

export const Route = createFileRoute("/one/schedules")({
  component: OneSchedulesPage,
});
