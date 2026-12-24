import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import type { OneMemory, OneState } from "@deniai/one/contract";
import { Button } from "@deniai/ui/components/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@deniai/ui/components/field";
import { Input } from "@deniai/ui/components/input";
import {
  PageSection,
  PageSectionContent,
  PageSectionDescription,
  PageSectionHeader,
  PageSectionTitle,
} from "@deniai/ui/components/page-section";
import { Textarea } from "@deniai/ui/components/textarea";
import { oneFetch, useOneCache, useOneErrorText } from "./one-api";
import { OneConfirmButton } from "./one-confirm";
import { OnePage, OneStateGate } from "./one-page";

const INSTRUCTIONS_LIMIT = 4000;

function detectedTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function InstructionsSection({ state }: { state: OneState }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const [value, setValue] = useState(state.instructions);
  const save = useMutation({
    mutationFn: (instructions: string) =>
      oneFetch<OneState>("state", { method: "PATCH", body: { instructions } }),
    onSuccess: (saved) => {
      cache.setState(saved);
      setValue(saved.instructions);
      toast.success(t("Saved. One keeps this in mind from now on."));
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const changed = value.trim() !== state.instructions.trim();
  return (
    <PageSection>
      <PageSectionHeader>
        <PageSectionTitle>{t("Always keep in mind")}</PageSectionTitle>
        <PageSectionDescription>
          {t(
            "Standing instructions One reads before every reply and every scheduled run: who you are, how you like answers, what to avoid.",
          )}
        </PageSectionDescription>
      </PageSectionHeader>
      <PageSectionContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(value.trim());
          }}
        >
          <Field>
            <FieldLabel htmlFor="one-instructions" className="sr-only">
              {t("Always keep in mind")}
            </FieldLabel>
            <Textarea
              id="one-instructions"
              value={value}
              rows={6}
              maxLength={INSTRUCTIONS_LIMIT}
              placeholder={t(
                "I work in product design in Tokyo. Answer briefly, conclusion first. Write to me in Japanese.",
              )}
              onChange={(event) => setValue(event.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={!changed || save.isPending}>
              {t("Save")}
            </Button>
          </div>
        </form>
      </PageSectionContent>
    </PageSection>
  );
}

function MemorySection({ memories }: { memories: OneMemory[] }) {
  const t = useExtracted();
  const format = useFormatter();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const forget = useMutation({
    mutationFn: (ids: string[]) =>
      oneFetch<{ memories: OneMemory[] }>("memories", { method: "DELETE", body: { ids } }),
    onSuccess: (result) => cache.patchState({ memories: result.memories }),
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <PageSection>
      <PageSectionHeader>
        <PageSectionTitle>{t("Memory")}</PageSectionTitle>
        <PageSectionDescription>
          {t(
            "What One chose to remember from your conversations. Ask it to remember something, or forget anything here.",
          )}
        </PageSectionDescription>
      </PageSectionHeader>
      <PageSectionContent>
        {memories.length ? (
          <>
            <ul className="flex flex-col">
              {memories.map((memory) => (
                <li
                  key={memory.id}
                  className="flex min-w-0 items-start gap-3 border-t py-3 first:border-t-0 first:pt-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p className="text-sm break-words whitespace-pre-wrap">{memory.text}</p>
                    <time
                      dateTime={memory.createdAt}
                      className="text-xs text-muted-foreground tabular-nums"
                    >
                      {format.dateTime(new Date(memory.createdAt), { dateStyle: "medium" })}
                    </time>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={forget.isPending}
                    aria-label={t("Forget: {text}", { text: memory.text.slice(0, 60) })}
                    onClick={() => forget.mutate([memory.id])}
                  >
                    {t("Forget")}
                  </Button>
                </li>
              ))}
            </ul>
            {memories.length > 1 ? (
              <div className="flex justify-end">
                <OneConfirmButton
                  variant="outline"
                  size="sm"
                  disabled={forget.isPending}
                  title={t("Forget everything?")}
                  description={t(
                    "One forgets all {count} memories. Your standing instructions and the conversation stay.",
                    { count: String(memories.length) },
                  )}
                  confirmLabel={t("Forget everything")}
                  onConfirm={() => forget.mutate(memories.map((memory) => memory.id))}
                >
                  {t("Forget everything")}
                </OneConfirmButton>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("One has not remembered anything yet.")}
          </p>
        )}
      </PageSectionContent>
    </PageSection>
  );
}

function TimezoneSection({ state }: { state: OneState }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const [value, setValue] = useState(state.timezone);
  const [error, setError] = useState<string | null>(null);
  const detected = detectedTimezone();
  const save = useMutation({
    mutationFn: (timezone: string) =>
      oneFetch<OneState>("state", { method: "PATCH", body: { timezone } }),
    onSuccess: (saved) => {
      cache.setState(saved);
      setValue(saved.timezone);
      toast.success(t("Time zone saved."));
    },
    onError: (caught) => setError(errorText(caught)),
  });
  const submit = (timezone: string) => {
    setError(null);
    setValue(timezone);
    save.mutate(timezone);
  };
  return (
    <PageSection>
      <PageSectionHeader>
        <PageSectionTitle>{t("Time zone")}</PageSectionTitle>
        <PageSectionDescription>
          {t("One uses it for dates and times, and new schedules start in it.")}
        </PageSectionDescription>
      </PageSectionHeader>
      <PageSectionContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) submit(value.trim());
          }}
        >
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="one-timezone" className="sr-only">
              {t("Time zone")}
            </FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="one-timezone"
                value={value}
                spellCheck={false}
                placeholder="Asia/Tokyo"
                aria-invalid={error ? true : undefined}
                className="min-w-0 flex-1 sm:max-w-xs"
                onChange={(event) => setValue(event.target.value)}
              />
              <Button
                type="submit"
                disabled={save.isPending || !value.trim() || value.trim() === state.timezone}
              >
                {t("Save")}
              </Button>
            </div>
            <FieldDescription>
              {t("An IANA name such as Asia/Tokyo or Europe/Berlin.")}
            </FieldDescription>
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
          {detected && detected !== state.timezone ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={save.isPending}
                onClick={() => submit(detected)}
              >
                {t("Use {timezone}", { timezone: detected })}
              </Button>
            </div>
          ) : null}
        </form>
      </PageSectionContent>
    </PageSection>
  );
}

/** `/one/settings`: standing instructions, memory and the time zone. */
export function OneSettingsPage() {
  const t = useExtracted();
  return (
    <OneStateGate>
      {(state) => (
        <OnePage title={t("Settings")} description={t("How One works for you.")}>
          <InstructionsSection state={state} />
          <MemorySection memories={state.memories} />
          <TimezoneSection state={state} />
        </OnePage>
      )}
    </OneStateGate>
  );
}
