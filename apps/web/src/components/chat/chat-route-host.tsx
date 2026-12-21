import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { dynamic } from "@/lib/dynamic";
import { usePathname, useRouter, useSearchParams } from "@/lib/navigation";
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChatInterfaceSkeleton } from "@/components/chat/chat-interface-skeleton";
import { DocumentTitle } from "@/components/document-title";
import { captureAccountEpoch } from "@/lib/account-query-boundary";
import { isChatCreationPending, subscribeChatCreations } from "@/lib/chat-creation";
import { useTRPC } from "@/lib/trpc/react";

/**
 * SPA-style chat host (chat-js ChatRouteHost pattern).
 *
 * /chat and /chat/$id routes render null, so route transitions only swap an
 * empty leaf. This host stays mounted in the app shell, keeps recently
 * visited chat panes alive, and loads message data via tRPC (prefetchable on
 * sidebar hover), so chat-to-chat navigation feels like an SPA.
 */

const ChatHome = dynamic(() => import("@/components/chat/home"), {
  loading: () => <ChatInterfaceSkeleton />,
});

const ChatInterface = dynamic(
  () => import("@/components/chat/chat-interface").then((mod) => mod.ChatInterface),
  { loading: () => <ChatInterfaceSkeleton /> },
);

const MAX_MOUNTED_CHATS = 5;

function ChatDocumentTitle({
  chatId,
  fallbackTitle,
}: {
  chatId: string;
  fallbackTitle?: string | null;
}) {
  const trpc = useTRPC();
  const { data } = useQuery(
    trpc.chat.getChats.queryOptions(undefined, {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    }),
  );
  const listTitle = data?.find((chat) => chat.id === chatId)?.title;
  const title = (listTitle ?? fallbackTitle)?.trim() || "New Chat";

  return <DocumentTitle title={title} />;
}

function parseChatRoute(pathname: string): { kind: "home" } | { kind: "chat"; id: string } | null {
  if (pathname === "/chat") {
    return { kind: "home" };
  }
  const match = /^\/chat\/([^/]+)$/.exec(pathname);
  if (!match) {
    return null;
  }
  return { kind: "chat", id: match[1] };
}

function nextMountedIds(prev: string[], activeId: string): string[] {
  if (prev.includes(activeId) && prev[prev.length - 1] === activeId) {
    return prev;
  }
  const without = prev.filter((entry) => entry !== activeId);
  const next = [...without, activeId];
  if (next.length <= MAX_MOUNTED_CHATS) {
    return next;
  }
  const droppable = next.slice(0, -1);
  const keep = droppable.slice(-(MAX_MOUNTED_CHATS - 1));
  return [...keep, activeId];
}

function useChatPanePage(id: string, isActive: boolean, projectIdFromQuery: string | null) {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();

  const pageQuery = useQuery(
    trpc.chat.getChatPage.queryOptions(
      { id },
      {
        staleTime: 30_000,
        refetchOnWindowFocus: isActive,
        refetchOnReconnect: isActive,
      },
    ),
  );

  // A chat started on this client has no row until its creation succeeds, so a
  // refetch reads null meanwhile (also after a failed creation, which the next
  // send retries). Keep the page the pane already shows, with the unsent prompt,
  // its attachments and its error, instead of unmounting it or ensuring the chat.
  const isCreationPending = useSyncExternalStore(
    subscribeChatCreations,
    () => isChatCreationPending(id),
    () => false,
  );
  const [lastPage, setLastPage] = useState(pageQuery.data ?? null);
  if (pageQuery.data && pageQuery.data !== lastPage) {
    setLastPage(pageQuery.data);
  }
  const page = pageQuery.data ?? (isCreationPending ? lastPage : null);

  const shouldEnsure = isActive && pageQuery.isSuccess && page === null;
  const paneIdRef = useRef(id);
  const projectIdRef = useRef(projectIdFromQuery);

  useEffect(() => {
    paneIdRef.current = id;
    projectIdRef.current = projectIdFromQuery;
  });

  // `mutate` is stable; the full mutation result changes identity on every
  // status update, which re-ran the effect below and flooded ensureChat.
  // Results started for a previous account must not reach the next one's cache.
  // The callbacks read refs, so they go to `useMutation` itself: React Compiler
  // skips a component that passes them to a plain function during render.
  const { mutate: ensureChat } = useMutation({
    ...trpc.chat.ensureChat.mutationOptions<() => boolean>(),
    retry: false,
    onMutate: () => captureAccountEpoch(queryClient),
    onSuccess: (row, variables, isSameAccount) => {
      if (
        !isSameAccount() ||
        variables.id !== paneIdRef.current ||
        (variables.projectId ?? null) !== projectIdRef.current
      ) {
        return;
      }
      queryClient.setQueryData(trpc.chat.getChatPage.queryKey({ id: variables.id }), row);
      void queryClient.invalidateQueries(trpc.chat.getChats.pathFilter());
      if (variables.projectId) {
        router.replace(`/chat/${variables.id}`, { scroll: false });
      }
    },
    onError: (_error, variables, isSameAccount) => {
      if (
        !isSameAccount?.() ||
        variables.id !== paneIdRef.current ||
        (variables.projectId ?? null) !== projectIdRef.current
      ) {
        return;
      }
      if (!queryClient.getQueryData(trpc.chat.getChatPage.queryKey({ id: variables.id }))) {
        window.location.replace("/chat");
      }
    },
  });

  // Request each (chat, project) pair once per pane, even if the effect re-runs.
  const ensuredKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldEnsure) {
      return;
    }
    const key = `${id}:${projectIdFromQuery ?? ""}`;
    if (ensuredKeyRef.current === key) {
      return;
    }
    ensuredKeyRef.current = key;
    ensureChat({ id, projectId: projectIdFromQuery });
  }, [ensureChat, id, projectIdFromQuery, shouldEnsure]);

  return page;
}

function ChatPane({ id, isActive }: { id: string; isActive: boolean }) {
  const searchParams = useSearchParams();
  const projectIdFromQuery = searchParams.get("projectId");
  const page = useChatPanePage(id, isActive, projectIdFromQuery);

  return (
    <div className="-m-3 flex min-h-0 flex-1 overflow-hidden md:-m-5">
      {isActive ? <ChatDocumentTitle chatId={id} fallbackTitle={page?.title} /> : null}
      {page ? (
        <ChatInterface
          id={id}
          isActive={isActive}
          initialMessages={page.messages as UIMessage[]}
          initialHasMore={page.hasMore}
          initialOldestIndex={page.oldestIndex}
          initialTitle={page.title}
          initialProjectId={page.projectId}
          initialProjectName={page.projectName ?? null}
          initialProjectDefaultModel={page.projectDefaultModel ?? null}
          initialModel={page.model ?? null}
        />
      ) : (
        <ChatInterfaceSkeleton />
      )}
    </div>
  );
}

function ChatPanes({ activeId }: { activeId: string }) {
  const [mountedIds, setMountedIds] = useState<string[]>([activeId]);
  const nextIds = nextMountedIds(mountedIds, activeId);
  if (nextIds !== mountedIds) {
    setMountedIds(nextIds);
  }

  return (
    <>
      {nextIds.map((id) => {
        const isActive = id === activeId;
        return (
          <div
            key={id}
            className={isActive ? "flex min-h-0 flex-1 flex-col" : "hidden"}
            aria-hidden={!isActive}
          >
            <Suspense fallback={<ChatInterfaceSkeleton />}>
              <ChatPane id={id} isActive={isActive} />
            </Suspense>
          </div>
        );
      })}
    </>
  );
}

function ChatRouteHostInner() {
  const pathname = usePathname();
  const route = parseChatRoute(pathname);

  if (!route) {
    return null;
  }

  if (route.kind === "home") {
    return (
      <div className="-m-3 flex min-h-0 flex-1 overflow-hidden md:-m-5">
        <DocumentTitle />
        <ChatHome />
      </div>
    );
  }

  return <ChatPanes activeId={route.id} />;
}

export function ChatRouteHost({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isChatRoute = parseChatRoute(pathname) !== null;

  if (!isChatRoute) {
    return children;
  }

  return (
    <>
      {/* Keep layout RequireAuth mounted so unauthenticated / expired sessions
          still redirect. The page itself is null; this slot is the auth gate. */}
      <div hidden>{children}</div>
      <Suspense fallback={<ChatInterfaceSkeleton />}>
        <ChatRouteHostInner />
      </Suspense>
    </>
  );
}
