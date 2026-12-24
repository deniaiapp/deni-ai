import { useState } from "react";
import { useExtracted } from "use-intl";
import { getPreferredReasoningEffort } from "@deniai/ai/models";
import type { OneState } from "@deniai/one/contract";
import { joinOneMode, parseOneMode, splitOneMode, type OneMode } from "@deniai/one/mode";
import { ChatComposerReasoningSelect } from "@/components/chat/chat-composer-controls";
import { ChatComposerModelPicker } from "@/components/chat/chat-composer-model-picker";
import { Composer } from "@/components/chat/composer";
import { useAvailableModels } from "@/hooks/use-available-models";
import { oneFetch, useOneCache } from "./one-api";

/**
 * The account's One mode (a chat catalog model and a reasoning level). A change is saved
 * as the default (`PATCH state`) and also sent with the next turn.
 */
export function useOneMode(state: OneState) {
  const cache = useOneCache();
  const [local, setLocal] = useState<OneMode | null>(null);
  const mode = local ?? parseOneMode(state.mode);
  const setMode = (next: OneMode) => {
    setLocal(next);
    cache.patchState({ mode: next });
    // The turn carries the mode too, so a failed save only loses the default.
    void oneFetch<OneState>("state", { method: "PATCH", body: { mode: next } })
      .then((saved) => cache.setState(saved))
      .catch(() => undefined);
  };
  return [mode, setMode] as const;
}

/** The chat model picker and reasoning select, over the models the plan allows in chat. */
function OneModelControls({
  value,
  onChange,
}: {
  value: OneMode;
  onChange: (mode: OneMode) => void;
}) {
  const t = useExtracted();
  const { availableModels } = useAvailableModels();
  const { model, reasoningEffort } = splitOneMode(value);
  const selectedModel = availableModels.find((item) => item.value === model);
  const efforts = selectedModel?.efforts ?? false;
  return (
    <>
      <ChatComposerModelPicker
        model={model}
        // The reasoning level follows the new model: joinOneMode keeps it when supported.
        onModelChange={(next) => onChange(joinOneMode(next, reasoningEffort))}
        availableModels={availableModels}
        selectedModel={selectedModel}
        ariaLabel={t("Model")}
      />
      <ChatComposerReasoningSelect
        reasoningEffort={reasoningEffort ?? getPreferredReasoningEffort(efforts)}
        onReasoningEffortChange={(effort) => onChange(joinOneMode(model, effort))}
        supportedEfforts={efforts}
        supportsReasoningEffort={efforts !== false}
      />
    </>
  );
}

/** One's message box: the chat `Composer` with text only, the model and the reasoning level. */
export function OneComposer({
  value,
  onValueChange,
  onSubmit,
  onStop,
  busy,
  disabled = false,
  mode,
  onModeChange,
}: {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: (text: string) => void;
  onStop: () => void;
  /** A turn is streaming: the submit button becomes Stop. */
  busy: boolean;
  disabled?: boolean;
  mode: OneMode;
  onModeChange: (mode: OneMode) => void;
}) {
  const t = useExtracted();
  return (
    <Composer
      value={value}
      onValueChange={onValueChange}
      onSubmit={() => {
        const text = value.trim();
        if (!text || busy || disabled) return;
        onSubmit(text);
      }}
      onStop={onStop}
      status={busy ? "streaming" : "ready"}
      isSubmitDisabled={busy ? false : disabled || !value.trim()}
      placeholder={t("Message One")}
      headerClassName="py-0!"
      attachmentsEnabled={false}
      tools={<OneModelControls value={mode} onChange={onModeChange} />}
    />
  );
}
