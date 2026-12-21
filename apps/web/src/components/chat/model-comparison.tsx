import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { Link, useRouter } from "@/lib/navigation";
import { useExtracted } from "use-intl";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, Save, Sparkles } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/api/root";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { CitationSourcesProvider } from "@/components/chat/inline-citation";
import { collectCitationSources } from "@/lib/chat-citations";
import { Composer, type ComposerMessage } from "@/components/chat/composer";
import { ComparisonSettingsControls } from "@/components/chat/comparison-settings";
import { SavedComparisonsList } from "@/components/chat/saved-comparisons-list";
import {
  comparisonSettingsSchema,
  normalizeComparisonSettings,
  type ComparisonSettings,
} from "@/lib/comparison-settings";
import { models } from "@deniai/ai/models";
import { Button } from "@deniai/ui/components/button";
import { ChatComposerModelPicker } from "@/components/chat/chat-composer-model-picker";
import { Spinner } from "@deniai/ui/components/spinner";
import { useAvailableModels } from "@/hooks/use-available-models";
import { getComparisonTurns } from "@/lib/comparison-conversation";
import { saveComparisonSession } from "@/lib/comparison-session-save";
import { createModelComparisonTransport } from "@/lib/model-comparison-transport";
import { isBodyTooLargeError } from "@/lib/trpc/limits";
import { useTRPC } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";

function Answer({
  messages,
  busy,
  error,
}: {
  messages: UIMessage[];
  busy: boolean;
  error: boolean;
}) {
  const t = useExtracted();
  const text = messages
    .flatMap((message) =>
      message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    )
    .join("\n\n");
  const citationSources = collectCitationSources(messages.flatMap((message) => message.parts));
  return (
    <Message from="assistant" className="max-w-none w-full">
      <MessageContent className="w-full min-w-0">
        {text ? (
          <CitationSourcesProvider sources={citationSources}>
            <MessageResponse>{text}</MessageResponse>
          </CitationSourcesProvider>
        ) : (
          <p className="text-sm text-muted-foreground">
            {busy ? t("Generating…") : t("The answer will appear here.")}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {t("This model could not complete its answer. Try again or choose another model.")}
          </p>
        )}
      </MessageContent>
    </Message>
  );
}

type Comparison = {
  leftId: string;
  rightId: string;
  leftModel: string;
  rightModel: string;
  leftName: string;
  rightName: string;
};

export function SavedModelComparison({ id }: { id: string }) {
  const trpc = useTRPC();
  const t = useExtracted();
  const saved = useQuery(trpc.chat.getComparison.queryOptions({ id }, { retry: false }));
  if (saved.isPending) return <p className="p-4">{t("Loading…")}</p>;
  if (saved.isError)
    return (
      <div className="p-4 space-y-3">
        <p role="alert">{t("Could not load this comparison.")}</p>
        <Link href="/compare" className="underline">
          {t("Compare models")}
        </Link>
      </div>
    );
  return <ModelComparison key={id} initialComparison={saved.data} />;
}

/** A faux answer column for the paywall preview: a model label over text lines. */
function ComparisonPreviewColumn({ label, widths }: { label: string; widths: string[] }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-background/60 p-4 text-left">
      <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
        <Sparkles className="size-3" />
        {label}
      </span>
      {widths.map((width, index) => (
        // Fixed decorative lines; the index is a stable key.
        <span key={index} className={cn("h-2 rounded-full bg-muted", width)} />
      ))}
    </div>
  );
}

function ComparisonAccessNotice({
  isAnonymous,
  billingEnabled,
  usage,
  hasComparison,
}: {
  isAnonymous: boolean;
  billingEnabled: boolean;
  usage: { isPending: boolean; isError: boolean };
  hasComparison: boolean;
}) {
  const t = useExtracted();
  const signedOut = isAnonymous && !hasComparison;

  if (!signedOut && usage.isPending) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }
  if (!signedOut && usage.isError) {
    return <p role="alert">{t("Unable to load your plan. Please try again.")}</p>;
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 py-8 text-center">
      {/* What comparing looks like: two answers to the same question, side by side. */}
      <div aria-hidden className="relative grid w-full grid-cols-2 gap-3">
        <ComparisonPreviewColumn
          label={t("First model")}
          widths={["w-full", "w-11/12", "w-4/5", "w-2/3"]}
        />
        <ComparisonPreviewColumn
          label={t("Second model")}
          widths={["w-full", "w-3/4", "w-full", "w-1/2"]}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-background to-transparent" />
      </div>
      <div className="flex flex-col items-center gap-2">
        <h2 className="text-xl font-semibold tracking-tight">
          {t("Compare answers side by side with Pro")}
        </h2>
        <p className="max-w-md text-sm text-pretty text-muted-foreground">
          {signedOut
            ? t("Sign in and upgrade to Pro or a team plan to compare models.")
            : t("Model comparison is available on Pro, including team plans.")}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {billingEnabled && (
          <Button
            render={
              <Link
                href={
                  signedOut ? "/auth/sign-in?redirectTo=/settings/billing" : "/settings/billing"
                }
              />
            }
            nativeButton={false}
          >
            {t("Upgrade plan")}
            <ArrowUpRight className="size-3.5" />
          </Button>
        )}
        {signedOut && (
          <Button
            variant="outline"
            render={<Link href="/auth/sign-in?redirectTo=/compare" />}
            nativeButton={false}
          >
            {t("Log in")}
          </Button>
        )}
      </div>
    </div>
  );
}

type ComparisonChat = ReturnType<typeof useChat>;
type ComparisonTurn = ReturnType<typeof getComparisonTurns>[number];

function ComparisonModelColumn({
  label,
  model,
  availableModels,
  onModelChange,
  name,
  chatId,
  chat,
  settings,
  settingsModel,
  locked,
  pickerDisabled,
  settingsDisabled,
  continuePending,
  webToolsAvailable,
  onSettingsChange,
  onContinue,
}: {
  label: string;
  model: (typeof models)[number] | undefined;
  availableModels: (typeof models)[number][];
  onModelChange: (value: string) => void;
  name: string | undefined;
  chatId: string | undefined;
  chat: ComparisonChat;
  settings: ComparisonSettings;
  settingsModel: (typeof models)[number] | undefined;
  locked: boolean;
  pickerDisabled: boolean;
  settingsDisabled: boolean;
  continuePending: boolean;
  webToolsAvailable: boolean;
  onSettingsChange: (settings: ComparisonSettings) => void;
  onContinue: () => void;
}) {
  const t = useExtracted();
  const lastMessage = chat.messages.at(-1);
  const canContinue =
    lastMessage?.role === "assistant" &&
    lastMessage.parts.some((part) => part.type === "text" && part.text.trim());

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 items-center gap-2">
        {name ? (
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
        ) : (
          <div className="min-w-0 flex-1">
            <ChatComposerModelPicker
              model={model?.value ?? ""}
              selectedModel={model}
              availableModels={availableModels}
              onModelChange={onModelChange}
              disabled={pickerDisabled}
              ariaLabel={label}
              className="max-w-full min-w-0"
            />
          </div>
        )}
        {chatId && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("Continue this chat")}
            title={t("Continue this chat")}
            disabled={locked || !canContinue}
            onClick={onContinue}
          >
            {continuePending ? <Spinner className="size-4" /> : <ArrowUpRight className="size-4" />}
          </Button>
        )}
      </div>
      <ComparisonSettingsControls
        model={settingsModel}
        settings={settings}
        onChange={onSettingsChange}
        disabled={settingsDisabled}
        webToolsAvailable={webToolsAvailable}
      />
    </div>
  );
}

function ComparisonToolbar({
  running,
  saving,
  canSave,
  savePending,
  saved,
  onSave,
  onReset,
}: {
  running: boolean;
  saving: boolean;
  canSave: boolean;
  savePending: boolean;
  saved: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  const t = useExtracted();

  return (
    <div className="flex items-center gap-2">
      <Button size="xs" variant="outline" disabled={running || saving || !canSave} onClick={onSave}>
        {savePending ? <Spinner className="size-3" /> : <Save className="size-3" />}
        {saved ? t("Saved") : t("Save comparison")}
      </Button>
      <Button size="xs" variant="ghost" disabled={running || saving} onClick={onReset}>
        {t("New comparison")}
      </Button>
    </div>
  );
}

function ComparisonComposerBar({
  input,
  onInputChange,
  onSubmit,
  onStop,
  running,
  submitDisabled,
  modelsAvailable,
  limitReached,
}: {
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: (message: ComposerMessage) => void;
  onStop: () => void;
  running: boolean;
  submitDisabled: boolean;
  modelsAvailable: boolean;
  limitReached: boolean;
}) {
  const t = useExtracted();

  return (
    <div className="mx-auto w-full max-w-6xl shrink-0 space-y-2 px-4 pb-4 pt-2">
      {!modelsAvailable && (
        <p className="text-sm text-muted-foreground">{t("Choose two different models.")}</p>
      )}
      {limitReached && (
        <p className="text-sm text-muted-foreground">{t("Start a new comparison to continue.")}</p>
      )}
      <Composer
        value={input}
        onValueChange={onInputChange}
        onSubmit={onSubmit}
        onStop={onStop}
        placeholder={t("Ask both models…")}
        status={running ? "streaming" : "ready"}
        attachmentsEnabled={false}
        compact
        globalDrop={false}
        isSubmitDisabled={submitDisabled}
      />
    </div>
  );
}

function ComparisonTurns({
  leftTurns,
  rightTurns,
  comparison,
  left,
  right,
}: {
  leftTurns: ComparisonTurn[];
  rightTurns: ComparisonTurn[];
  comparison: Comparison | null;
  left: ComparisonChat;
  right: ComparisonChat;
}) {
  return leftTurns.map((turn, index) => {
    const latest = index === leftTurns.length - 1;
    return (
      <div key={turn.question.id} className="space-y-4">
        <Message from="user">
          <MessageContent className="whitespace-pre-wrap break-words">
            {turn.question.parts
              .flatMap((part) => (part.type === "text" ? [part.text] : []))
              .join("\n")}
          </MessageContent>
        </Message>
        <div className="grid gap-4 md:grid-cols-2">
          {[
            { name: comparison?.leftName, answers: turn.answers, chat: left },
            {
              name: comparison?.rightName,
              answers: rightTurns[index]?.answers ?? [],
              chat: right,
            },
          ].map(({ name, answers, chat }, side) => (
            <article
              key={side}
              className="min-w-0 space-y-3 rounded-card border bg-card p-4"
              aria-label={name}
            >
              <h2 className="text-xs font-medium text-muted-foreground">{name}</h2>
              <Answer
                messages={answers}
                busy={latest && (chat.status === "submitted" || chat.status === "streaming")}
                error={latest && Boolean(chat.error)}
              />
            </article>
          ))}
        </div>
      </div>
    );
  });
}

function useModelComparison(
  initialComparison?: inferRouterOutputs<AppRouter>["chat"]["getComparison"],
) {
  const trpc = useTRPC();
  const t = useExtracted();
  const router = useRouter();
  const { availableModels, platformCapabilities, isAnonymous } = useAvailableModels();
  const billingEnabled = platformCapabilities.features.billing;
  const webToolsAvailable = platformCapabilities.features.webSearch;
  const [leftSettings, setLeftSettings] = useState(() =>
    comparisonSettingsSchema.parse(initialComparison?.leftSettings ?? {}),
  );
  const [rightSettings, setRightSettings] = useState(() =>
    comparisonSettingsSchema.parse(initialComparison?.rightSettings ?? {}),
  );
  const usage = useQuery(trpc.billing.usage.queryOptions(undefined, { enabled: !isAnonymous }));
  const eligible = usage.data?.tier === "pro";
  const [input, setInput] = useState("");
  const [leftSelection, setLeftSelection] = useState("");
  const [rightSelection, setRightSelection] = useState("");
  const leftModel =
    availableModels.find((model) => model.value === leftSelection) ?? availableModels[0];
  const rightModel =
    availableModels.find((model) => model.value === rightSelection) ??
    availableModels.find((model) => model.value !== leftModel?.value);
  const [comparison, setComparison] = useState<Comparison | null>(() =>
    initialComparison
      ? {
          leftId: crypto.randomUUID(),
          rightId: crypto.randomUUID(),
          leftModel: initialComparison.leftModel,
          rightModel: initialComparison.rightModel,
          leftName: initialComparison.leftName,
          rightName: initialComparison.rightName,
        }
      : null,
  );
  const [sessionId, setSessionId] = useState(initialComparison?.id);
  const [dirty, setDirty] = useState(false);
  const history = useQuery(trpc.chat.getComparisons.queryOptions());
  const saveSession = useMutation(trpc.chat.saveComparisonSession.mutationOptions());
  const [running, setRunning] = useState(false);
  const submitLock = useRef(false);
  const saveLock = useRef(false);
  const transport = useMemo(() => createModelComparisonTransport(), []);
  const left = useChat({
    transport,
    messages: initialComparison?.leftMessages,
    throttle: 50,
  });
  const right = useChat({
    transport,
    messages: initialComparison?.rightMessages,
    throttle: 50,
  });
  const save = useMutation(trpc.chat.saveComparison.mutationOptions());
  const savedIds = useRef(new Map<string, string>());
  const queryClient = useQueryClient();
  const leftTurns = getComparisonTurns(left.messages);
  const rightTurns = getComparisonTurns(right.messages);
  const limitReached = Math.max(left.messages.length, right.messages.length) >= 199;
  const modelsAvailable = comparison
    ? [comparison.leftModel, comparison.rightModel].every((value) =>
        availableModels.some((model) => model.value === value),
      )
    : Boolean(leftModel && rightModel && leftModel.value !== rightModel.value);

  async function compare(message: ComposerMessage) {
    if (
      submitLock.current ||
      saveLock.current ||
      !eligible ||
      !message.text.trim() ||
      message.files.length ||
      !modelsAvailable ||
      limitReached
    )
      return;
    const next =
      comparison ??
      (leftModel && rightModel
        ? {
            leftId: crypto.randomUUID(),
            rightId: crypto.randomUUID(),
            leftModel: leftModel.value,
            rightModel: rightModel.value,
            leftName: leftModel.name,
            rightName: rightModel.name,
          }
        : null);
    if (!next) return;
    submitLock.current = true;
    setRunning(true);
    setComparison(next);
    setDirty(true);
    setInput("");
    // Saving again after another turn must include the updated transcript.
    savedIds.current.clear();
    // Promise.finally instead of try/finally keeps this function compilable by React Compiler.
    await Promise.resolve()
      .then(() =>
        Promise.allSettled([
          left.sendMessage(
            { text: message.text.trim() },
            {
              body: {
                id: next.leftId,
                model: next.leftModel,
                comparison: true,
                ...normalizeComparisonSettings(
                  models.find((model) => model.value === next.leftModel),
                  leftSettings,
                  webToolsAvailable,
                ),
              },
            },
          ),
          right.sendMessage(
            { text: message.text.trim() },
            {
              body: {
                id: next.rightId,
                model: next.rightModel,
                comparison: true,
                ...normalizeComparisonSettings(
                  models.find((model) => model.value === next.rightModel),
                  rightSettings,
                  webToolsAvailable,
                ),
              },
            },
          ),
        ]),
      )
      .finally(() => {
        submitLock.current = false;
        setRunning(false);
        void queryClient.invalidateQueries(trpc.billing.usage.pathFilter());
      });
  }

  function reset() {
    if (submitLock.current || saveLock.current) return;
    left.setMessages([]);
    right.setMessages([]);
    savedIds.current.clear();
    setComparison(null);
    setSessionId(undefined);
    setDirty(false);
    setLeftSettings(comparisonSettingsSchema.parse({}));
    setRightSettings(comparisonSettingsSchema.parse({}));
    if (initialComparison) router.push("/compare");
    // Only the address changes: the router (and this mounted page) stay where they are.
    else window.history.replaceState(window.history.state, "", "/compare");
    setInput("");
  }

  async function saveWholeComparison() {
    if (saveLock.current || submitLock.current || !comparison) return;
    saveLock.current = true;
    const previousId = sessionId;
    const transcript = {
      leftModel: comparison.leftModel,
      rightModel: comparison.rightModel,
      leftSettings: normalizeComparisonSettings(
        models.find((model) => model.value === comparison.leftModel),
        leftSettings,
        webToolsAvailable,
      ),
      rightSettings: normalizeComparisonSettings(
        models.find((model) => model.value === comparison.rightModel),
        rightSettings,
        webToolsAvailable,
      ),
      leftMessages: left.messages as unknown as Record<string, unknown>[],
      rightMessages: right.messages as unknown as Record<string, unknown>[],
    };
    await Promise.resolve()
      .then(() =>
        saveComparisonSession((id) => saveSession.mutateAsync({ id, ...transcript }), previousId),
      )
      .then(
        ({ id, recreated }) => {
          // Deleted in another tab or on another device: saved as a new comparison.
          if (recreated && previousId) {
            void queryClient.invalidateQueries({
              ...trpc.chat.getComparison.queryFilter({ id: previousId }),
              refetchType: "none",
            });
          }
          setSessionId(id);
          setDirty(false);
          window.history.replaceState(window.history.state, "", `/compare/${id}`);
          void queryClient.invalidateQueries(trpc.chat.getComparisons.pathFilter());
          void queryClient.invalidateQueries(trpc.chat.getComparison.queryFilter({ id }));
          toast.success(
            recreated
              ? t("The saved comparison was deleted, so this was saved as a new comparison.")
              : t("Comparison saved."),
          );
        },
        (error: unknown) =>
          // Retrying a body over the cap can never succeed.
          toast.error(
            isBodyTooLargeError(error)
              ? t("This comparison is too large to save.")
              : t("Could not save this comparison. Please try again."),
          ),
      )
      .finally(() => {
        saveLock.current = false;
      });
  }

  const saving = save.isPending || saveSession.isPending;
  const canSaveSession =
    eligible &&
    dirty &&
    [left, right].every(
      (chat) =>
        chat.messages.at(-1)?.role === "assistant" &&
        chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text.trim()),
    );

  function updateSettings(side: "left" | "right", settings: ComparisonSettings) {
    if (submitLock.current || saveLock.current || !eligible) return;
    if (side === "left") setLeftSettings(settings);
    else setRightSettings(settings);
    setDirty(true);
  }

  async function continueChat(id: string, messages: UIMessage[]) {
    if (saveLock.current || submitLock.current) return;
    saveLock.current = true;
    await Promise.resolve()
      .then(async () => {
        let savedId = savedIds.current.get(id);
        if (!savedId) {
          savedId = await save.mutateAsync({
            messages: messages as unknown as Record<string, unknown>[],
          });
          savedIds.current.set(id, savedId);
          void queryClient.invalidateQueries(trpc.chat.getChats.pathFilter());
        }
        router.push(`/chat/${savedId}`);
      })
      .catch((error: unknown) =>
        toast.error(
          isBodyTooLargeError(error)
            ? t("This answer is too large to save as a chat.")
            : t("Could not save this answer. Please try again."),
        ),
      )
      .finally(() => {
        saveLock.current = false;
      });
  }

  const showAccessNotice =
    (isAnonymous && !comparison) || usage.isPending || usage.isError || (!eligible && !comparison);

  return {
    availableModels,
    billingEnabled,
    canSaveSession,
    compare,
    comparison,
    continueChat,
    dirty,
    eligible,
    history,
    input,
    isAnonymous,
    left,
    leftModel,
    leftSettings,
    leftTurns,
    limitReached,
    modelsAvailable,
    reset,
    right,
    rightModel,
    rightSettings,
    rightTurns,
    running,
    save,
    saveSession,
    saveWholeComparison,
    saving,
    sessionId,
    setInput,
    setLeftSelection,
    setRightSelection,
    updateSettings,
    usage,
    showAccessNotice,
    webToolsAvailable,
  };
}

function ComparisonEmptyState() {
  const t = useExtracted();

  return (
    <ConversationEmptyState>
      <div className="max-w-lg space-y-3 text-center text-sm text-muted-foreground">
        <p>
          {t(
            "Continue the conversation with both models. Each model keeps its own context and uses your existing quota.",
          )}
        </p>
        <p className="text-xs">
          {t(
            "Save both conversations with Save comparison and reopen them from Saved comparisons. Continue this chat saves only one model's conversation. Unsaved changes are lost when you leave.",
          )}
        </p>
      </div>
    </ConversationEmptyState>
  );
}

type ComparisonState = ReturnType<typeof useModelComparison>;

function ComparisonModelGrid({ state }: { state: ComparisonState }) {
  const t = useExtracted();
  const {
    availableModels,
    comparison,
    continueChat,
    eligible,
    left,
    leftModel,
    leftSettings,
    right,
    rightModel,
    rightSettings,
    running,
    save,
    saving,
    setLeftSelection,
    setRightSelection,
    updateSettings,
    webToolsAvailable,
  } = state;

  return (
    <div className="grid grid-cols-2 gap-3 border-b pb-3">
      {[
        {
          label: t("First model"),
          model: leftModel,
          change: setLeftSelection,
          name: comparison?.leftName,
          id: comparison?.leftId,
          chat: left,
          settings: leftSettings,
          side: "left" as const,
        },
        {
          label: t("Second model"),
          model: rightModel,
          change: setRightSelection,
          name: comparison?.rightName,
          id: comparison?.rightId,
          chat: right,
          settings: rightSettings,
          side: "right" as const,
        },
      ].map(({ label, model, change, name, id, chat, settings, side }) => (
        <ComparisonModelColumn
          key={label}
          label={label}
          model={model}
          availableModels={availableModels}
          onModelChange={change}
          name={name}
          chatId={id}
          chat={chat}
          settings={settings}
          settingsModel={
            comparison
              ? models.find(
                  (entry) =>
                    entry.value ===
                    (side === "left" ? comparison.leftModel : comparison.rightModel),
                )
              : model
          }
          locked={running || saving}
          pickerDisabled={running || saving || Boolean(comparison)}
          settingsDisabled={running || saving || !eligible}
          continuePending={save.isPending}
          webToolsAvailable={webToolsAvailable}
          onSettingsChange={(next) => updateSettings(side, next)}
          onContinue={() => id && void continueChat(id, chat.messages)}
        />
      ))}
    </div>
  );
}

export function ModelComparison({
  initialComparison,
}: {
  initialComparison?: inferRouterOutputs<AppRouter>["chat"]["getComparison"];
}) {
  const state = useModelComparison(initialComparison);
  const {
    billingEnabled,
    canSaveSession,
    compare,
    comparison,
    dirty,
    eligible,
    history,
    input,
    isAnonymous,
    left,
    leftTurns,
    limitReached,
    modelsAvailable,
    reset,
    right,
    rightTurns,
    running,
    saveSession,
    saveWholeComparison,
    saving,
    sessionId,
    setInput,
    usage,
    showAccessNotice,
  } = state;
  const t = useExtracted();

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="mx-auto w-full max-w-6xl shrink-0 space-y-3 px-4 pt-1">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-sm leading-5 font-semibold">{t("Compare models")}</h1>
          </div>
          {comparison && (
            <ComparisonToolbar
              running={running}
              saving={saving}
              canSave={canSaveSession}
              savePending={saveSession.isPending}
              saved={Boolean(sessionId) && !dirty}
              onSave={() => void saveWholeComparison()}
              onReset={reset}
            />
          )}
        </div>
        <SavedComparisonsList
          history={history}
          activeId={sessionId}
          locked={running || saving}
          onDeleted={(id) => {
            // Leave a deleted comparison instead of saving into a row that is gone.
            if (id === sessionId) reset();
          }}
        />
        {(eligible || comparison) && <ComparisonModelGrid state={state} />}
      </header>
      <Conversation className="min-h-0">
        <ConversationContent className="mx-auto w-full max-w-6xl">
          {showAccessNotice ? (
            <ComparisonAccessNotice
              isAnonymous={isAnonymous}
              billingEnabled={billingEnabled}
              usage={usage}
              hasComparison={Boolean(comparison)}
            />
          ) : leftTurns.length === 0 ? (
            <ComparisonEmptyState />
          ) : (
            <ComparisonTurns
              leftTurns={leftTurns}
              rightTurns={rightTurns}
              comparison={comparison}
              left={left}
              right={right}
            />
          )}
        </ConversationContent>
        <ConversationScrollButton aria-label={t("Scroll to bottom")} />
      </Conversation>
      {eligible && (
        <ComparisonComposerBar
          input={input}
          onInputChange={setInput}
          onSubmit={(message) => void compare(message)}
          onStop={() => {
            void left.stop();
            void right.stop();
          }}
          running={running}
          submitDisabled={saving || !modelsAvailable || limitReached || !input.trim()}
          modelsAvailable={modelsAvailable}
          limitReached={limitReached}
        />
      )}
    </section>
  );
}
