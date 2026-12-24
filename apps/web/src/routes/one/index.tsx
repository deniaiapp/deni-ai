import { createFileRoute } from "@tanstack/react-router";
import { OneConversation } from "@/components/one/one-conversation";

export const Route = createFileRoute("/one/")({
  component: OneConversation,
});
