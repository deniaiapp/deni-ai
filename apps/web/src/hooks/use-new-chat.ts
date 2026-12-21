import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@/lib/navigation";
import { captureAccountEpoch } from "@/lib/account-query-boundary";
import { trackChatCreation } from "@/lib/chat-creation";
import { makeTRPCClient } from "@/lib/trpc/client";
import { useTRPC } from "@/lib/trpc/react";

type NewChatOptions = {
  projectId?: string | null;
};

/**
 * "New chat" buttons and shortcuts: open the home composer (with the project
 * preselected). Nothing is created until the first message is sent from there,
 * so pressing it repeatedly cannot pile up empty chats.
 */
export function useGoToNewChat() {
  const router = useRouter();
  return (options?: NewChatOptions) => {
    const projectId = options?.projectId ?? null;
    router.push(projectId ? `/chat?projectId=${encodeURIComponent(projectId)}` : "/chat");
  };
}

/**
 * Create a chat for a first message (the home composer): generate a client-side
 * id and navigate immediately.
 * Seeds the SPA ChatRouteHost cache and sidebar list so the empty pane paints
 * with no loading flash; ensureChat persists the DB row in the background.
 */
export function useNewChat() {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();

  return (options?: NewChatOptions): string => {
    const id = crypto.randomUUID();
    const projectId = options?.projectId ?? null;
    const now = new Date();

    queryClient.setQueryData(trpc.chat.getChats.queryKey(), (old) => [
      {
        id,
        title: "New Chat",
        projectId,
        pinned: false,
        folder: null,
        tags: [],
        created_at: now,
        updated_at: now,
      },
      ...(old ?? []),
    ]);

    // Seed SPA host cache so the pane paints without waiting on the network.
    queryClient.setQueryData(trpc.chat.getChatPage.queryKey({ id }), {
      id,
      title: "New Chat",
      projectId,
      projectName: null,
      projectDefaultModel: null,
      model: null,
      messages: [],
      oldestIndex: 0,
      hasMore: false,
    });

    // Persist row ASAP; sends to this chat wait for it (and retry a failed
    // creation) via ensureChatCreated, since /api/chat needs the row. A row
    // returned after the account changed must not reach the next account's cache.
    const isSameAccount = captureAccountEpoch(queryClient);
    void trackChatCreation(id, async () => {
      const row = await makeTRPCClient().chat.ensureChat.mutate({ id, projectId });
      if (isSameAccount()) queryClient.setQueryData(trpc.chat.getChatPage.queryKey({ id }), row);
    });

    const url = projectId
      ? `/chat/${id}?projectId=${encodeURIComponent(projectId)}`
      : `/chat/${id}`;
    router.prefetch(url);
    router.push(url);

    return id;
  };
}
