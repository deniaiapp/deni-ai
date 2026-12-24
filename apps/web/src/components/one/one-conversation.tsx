import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useChat } from "@ai-sdk/react";
import { useMutation } from "@tanstack/react-query";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import {
  Bot as BotIcon,
  Monitor as MonitorIcon,
  Plug as PlugIcon,
  RotateCcw as RotateCcwIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import {
  isActiveOneTask,
  type OneChatRequest,
  type OneMessage,
  type OneState,
} from "@deniai/one/contract";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@deniai/ui/components/alert";
import { Button } from "@deniai/ui/components/button";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { DocumentTitle } from "@/components/document-title";
import { Link } from "@/lib/navigation";
import {
  finishedTasksMark,
  oneFetch,
  oneKeys,
  oneUrl,
  parseOneChatError,
  useOneCache,
  useOneConversation,
  useOneErrorText,
  useOneTasks,
} from "./one-api";
import { OneComposer, useOneMode } from "./one-composer";
import { OneComputerPanel } from "./one-computer-panel";
import { OneConfirmButton } from "./one-confirm";
import { OneMessageView, OneTypingIndicator } from "./one-message";
import { OneLoadError, OneLoading, OneStateGate } from "./one-page";
import { awaitingReply, isContextReset } from "./one-tools";

function ChatErrorAlert({ error, onDismiss }: { error: Error; onDismiss: () => void }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const { code, detail } = parseOneChatError(error);
  let title = t("One could not answer");
  let action: ReactNode = null;
  if (code === "usage_limit") {
    title = t("Usage limit reached");
    action = (
      <Button size="xs" render={<Link href="/settings/billing" />} nativeButton={false}>
        {t("See plans")}
      </Button>
    );
  } else if (code === "llm_unconfigured") {
    title = t("No AI model is configured");
  } else if (code === "rate_limited") {
    title = t("Slow down a little");
  }
  return (
    <Alert variant="destructive" className="has-data-[slot=alert-action]:pr-40">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{errorText.byCode(code, detail)}</AlertDescription>
      <AlertAction className="flex gap-2">
        {action}
        <Button size="xs" variant="ghost" onClick={onDismiss}>
          {t("Dismiss")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

/** The first visit: what One is, a few things to ask, and where to connect apps. */
function FirstRun({ onPick }: { onPick: (prompt: string) => void }) {
  const t = useExtracted();
  const starters = [
    t("Every weekday at 8 in the morning, brief me on my calendar, the weather and the top news."),
    t("Remember that I like short answers with the conclusion first."),
    t("Research the best three options for a standing desk and save a comparison as a file."),
    t("What can you do for me, and what do you need from me to do it?"),
  ];
  return (
    <div className="flex flex-1 animate-fade-in-up flex-col justify-center gap-6 py-8">
      <div className="flex flex-col gap-2">
        <BotIcon className="size-8 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-xl font-semibold text-balance">{t("This is One, your own agent")}</h1>
        <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground">
          {t(
            "One keeps a single conversation with you, remembers what matters and can work on a schedule while you are away, with its own computer and the apps you connect. It always stops and asks before it sends, publishes, pays for or deletes anything.",
          )}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">{t("Try asking")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {starters.map((starter) => (
            <li key={starter} className="flex">
              <button
                type="button"
                onClick={() => onPick(starter)}
                className="w-full rounded-card border px-3.5 py-3 text-left text-sm text-pretty outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {starter}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-sm text-muted-foreground">
        <Link
          href="/one/apps"
          className="inline-flex items-center gap-1.5 rounded-sm font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <PlugIcon className="size-3.5" aria-hidden="true" />
          {t("Connect your apps")}
        </Link>{" "}
        {t("so One can work with your mail, calendar and tools.")}
      </p>
    </div>
  );
}

/** The schedule that runs next, if any is enabled. */
function nextSchedule(state: OneState) {
  return state.schedules
    .filter((schedule) => schedule.enabled && schedule.nextRunAt)
    .toSorted((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""))[0];
}

function ConversationView({
  state,
  initialMessages,
}: {
  state: OneState;
  initialMessages: OneMessage[];
}) {
  const t = useExtracted();
  const format = useFormatter();
  const cache = useOneCache();
  const errorText = useOneErrorText();
  const [mode, setMode] = useOneMode(state);
  const [input, setInput] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const composerRef = useRef<HTMLDivElement>(null);

  // The transport is created once; it reads the mode of the moment the turn is sent.
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const transport = useMemo(
    () =>
      new DefaultChatTransport<OneMessage>({
        api: oneUrl("chat"),
        // The server holds the history: only the newest message travels.
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { messages: messages.slice(-1), mode: modeRef.current } satisfies OneChatRequest,
        }),
      }),
    [],
  );
  const {
    messages,
    setMessages,
    sendMessage,
    status,
    stop,
    error,
    clearError,
    addToolApprovalResponse,
  } = useChat<OneMessage>({
    id: "one",
    messages: initialMessages,
    // Streamed chunks arrive faster than the eye follows; render them at most every 50 ms.
    throttle: 50,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: () => {
      // A turn can change memories, schedules and the computer.
      void cache.invalidate(oneKeys.state);
      void cache.invalidate(oneKeys.computer(true));
    },
  });
  const streaming = status === "submitted" || status === "streaming";
  const streamingRef = useRef(streaming);
  useEffect(() => {
    streamingRef.current = streaming;
  }, [streaming]);

  // Background tasks: when one ends, its message is already in the server's conversation.
  const tasks = useOneTasks();
  const activeTask = (tasks.data ?? state.tasks).find((task) => isActiveOneTask(task.status));
  const tasksLoaded = tasks.data !== undefined;
  const finishedMark = finishedTasksMark(tasks.data);
  const seenMark = useRef<string | null>(null);
  useEffect(() => {
    if (!tasksLoaded) return;
    if (seenMark.current === null) {
      seenMark.current = finishedMark;
      return;
    }
    // A reply being streamed is not replaced under the person; the reload waits for it.
    if (seenMark.current === finishedMark || streaming) return;
    seenMark.current = finishedMark;
    void oneFetch<{ messages: OneMessage[] }>("conversation")
      .then((result) => {
        if (!streamingRef.current) setMessages(result.messages);
        return cache.invalidate(oneKeys.state);
      })
      .catch(() => undefined);
  }, [tasksLoaded, finishedMark, streaming, setMessages, cache]);

  // The page is open, so whatever One wrote while the person was away has been seen.
  const unread = state.unread;
  useEffect(() => {
    if (!unread) return;
    void oneFetch<{ ok: true }>("conversation/read", { method: "POST" })
      .then(() => cache.patchState({ unread: false }))
      .catch(() => undefined);
  }, [unread, cache]);

  const reset = useMutation({
    mutationFn: (clear: boolean) =>
      oneFetch<{ messages: OneMessage[] }>("conversation/reset", {
        body: clear ? { clear: true } : {},
      }),
    onSuccess: (result) => {
      setMessages(result.messages);
      clearError();
    },
    onError: (caught) => toast.error(errorText(caught)),
  });

  const last = messages.at(-1);
  const upcoming = nextSchedule(state);
  const canSend = state.capabilities.llm;
  const statusText = streaming
    ? t("Working…")
    : activeTask
      ? t("Working in the background: {title}", { title: activeTask.title })
      : upcoming?.nextRunAt
        ? t("Ready · Next: {name}, {time}", {
            name: upcoming.name,
            time: format.dateTime(new Date(upcoming.nextRunAt), {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })
        : t("Ready");

  const pickStarter = (prompt: string) => {
    setInput(prompt);
    requestAnimationFrame(() => composerRef.current?.querySelector("textarea")?.focus());
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("Conversation")}>
        <div className="flex min-h-11 shrink-0 items-center gap-2 border-b px-3 py-1.5 md:px-4">
          <p
            role="status"
            className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground"
          >
            <span
              aria-hidden="true"
              className={
                streaming || activeTask
                  ? "size-2 shrink-0 rounded-full bg-amber-500"
                  : "size-2 shrink-0 rounded-full border border-muted-foreground"
              }
            />
            <span className="truncate">{statusText}</span>
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {streaming ? (
              <Button type="button" variant="outline" size="xs" onClick={() => void stop()}>
                <SquareIcon aria-hidden="true" />
                {t("Stop")}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={
                    reset.isPending ||
                    messages.length === 0 ||
                    (last !== undefined && isContextReset(last))
                  }
                  title={t("Earlier messages stay here, but One no longer reads them.")}
                  onClick={() => reset.mutate(false)}
                >
                  <RotateCcwIcon aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">{t("Start fresh")}</span>
                </Button>
                <OneConfirmButton
                  variant="ghost"
                  size="xs"
                  disabled={reset.isPending || messages.length === 0}
                  title={t("Clear the conversation?")}
                  description={t(
                    "Every message is deleted for good. One keeps its memory, schedules, apps and files.",
                  )}
                  confirmLabel={t("Clear")}
                  onConfirm={() => reset.mutate(true)}
                >
                  <Trash2Icon aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">{t("Clear")}</span>
                </OneConfirmButton>
              </>
            )}
            <Button
              type="button"
              variant={panelOpen ? "secondary" : "ghost"}
              size="xs"
              aria-pressed={panelOpen}
              onClick={() => setPanelOpen((open) => !open)}
            >
              <MonitorIcon aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{t("Computer")}</span>
            </Button>
          </div>
        </div>
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="mx-auto min-h-full w-full max-w-[46rem] gap-6 px-4 py-6">
            {messages.length === 0 && !streaming ? <FirstRun onPick={pickStarter} /> : null}
            {messages.map((message, index) => (
              <OneMessageView
                key={message.id || `message-${index}`}
                message={message}
                live={streaming && index === messages.length - 1}
                approvalsDisabled={streaming}
                onApprovalResponse={(id, approved) =>
                  void addToolApprovalResponse({ id, approved })
                }
              />
            ))}
            {streaming && awaitingReply(messages) ? <OneTypingIndicator /> : null}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
        <div
          ref={composerRef}
          className="mx-auto flex w-full max-w-[46rem] shrink-0 flex-col gap-2 px-3 pt-2 pb-4 md:px-4"
        >
          {error ? <ChatErrorAlert error={error} onDismiss={clearError} /> : null}
          {canSend ? null : (
            <Alert>
              <AlertTitle>{t("No AI model is configured")}</AlertTitle>
              <AlertDescription>{errorText.byCode("llm_unconfigured")}</AlertDescription>
            </Alert>
          )}
          <OneComposer
            value={input}
            onValueChange={setInput}
            onSubmit={(text) => {
              setInput("");
              clearError();
              void sendMessage({ text });
            }}
            onStop={() => void stop()}
            busy={streaming}
            disabled={!canSend || reset.isPending}
            mode={mode}
            onModeChange={setMode}
          />
        </div>
      </section>
      <OneComputerPanel
        open={panelOpen}
        onOpenChange={setPanelOpen}
        state={state}
        working={streaming || Boolean(activeTask)}
      />
    </div>
  );
}

function ConversationLoader({ state }: { state: OneState }) {
  // Asked for only now: `GET state` has answered, so the agent exists.
  const conversation = useOneConversation({ enabled: true });
  if (conversation.data) {
    return <ConversationView state={state} initialMessages={conversation.data} />;
  }
  if (conversation.isPending) return <OneLoading />;
  return <OneLoadError error={conversation.error} onRetry={() => void conversation.refetch()} />;
}

/** `/one`: the single continuing conversation with One. */
export function OneConversation() {
  return (
    <>
      <DocumentTitle title="Deni One" />
      <OneStateGate>{(state) => <ConversationLoader state={state} />}</OneStateGate>
    </>
  );
}
