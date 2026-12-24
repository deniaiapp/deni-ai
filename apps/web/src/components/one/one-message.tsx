import { useState, type ReactNode } from "react";
import {
  AlertCircleIcon,
  Ban as BanIcon,
  CalendarClock as CalendarClockIcon,
  CheckIcon,
  CircleIcon,
  Loader2Icon,
  ShieldQuestion as ShieldQuestionIcon,
} from "lucide-react";
import { useExtracted, useFormatter } from "use-intl";
import type { OneMessage, OneToolName } from "@deniai/one/contract";
import { Button } from "@deniai/ui/components/button";
import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";
import {
  callAppArguments,
  callAppTarget,
  isContextReset,
  isOneToolPart,
  needsPersonApproval,
  oneToolDetail,
  oneToolName,
  oneToolPhase,
  rawToolName,
  type OneToolPart,
  type OneToolPhase,
} from "./one-tools";

type ToolLabels = { running: string; done: string; failed: string };

function humanizeToolName(name: string) {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .toLowerCase();
}

/** What each step is called while it runs, once it is done and when it failed. */
function useToolLabels() {
  const t = useExtracted();
  return (part: OneToolPart): ToolLabels => {
    const name = oneToolName(part);
    if (name === "callApp") {
      const app = callAppTarget(part.input).app;
      return app
        ? {
            running: t("Using {app}", { app }),
            done: t("Used {app}", { app }),
            failed: t("Couldn't use {app}", { app }),
          }
        : {
            running: t("Using a connected app"),
            done: t("Used a connected app"),
            failed: t("Couldn't use a connected app"),
          };
    }
    const labels: Record<Exclude<OneToolName, "callApp">, ToolLabels> = {
      remember: {
        running: t("Saving to memory"),
        done: t("Saved to memory"),
        failed: t("Couldn't save to memory"),
      },
      forget: {
        running: t("Forgetting a memory"),
        done: t("Forgot a memory"),
        failed: t("Couldn't forget the memory"),
      },
      createSchedule: {
        running: t("Creating a schedule"),
        done: t("Created a schedule"),
        failed: t("Couldn't create the schedule"),
      },
      listSchedules: {
        running: t("Checking your schedules"),
        done: t("Checked your schedules"),
        failed: t("Couldn't check your schedules"),
      },
      updateSchedule: {
        running: t("Updating a schedule"),
        done: t("Updated a schedule"),
        failed: t("Couldn't update the schedule"),
      },
      deleteSchedule: {
        running: t("Deleting a schedule"),
        done: t("Deleted a schedule"),
        failed: t("Couldn't delete the schedule"),
      },
      webSearch: {
        running: t("Searching the web"),
        done: t("Searched the web"),
        failed: t("Couldn't search the web"),
      },
      runCommand: {
        running: t("Running a command"),
        done: t("Ran a command"),
        failed: t("Couldn't run the command"),
      },
      listFiles: {
        running: t("Looking at files"),
        done: t("Looked at files"),
        failed: t("Couldn't look at the files"),
      },
      readFile: {
        running: t("Reading a file"),
        done: t("Read a file"),
        failed: t("Couldn't read the file"),
      },
      writeFile: {
        running: t("Writing a file"),
        done: t("Wrote a file"),
        failed: t("Couldn't write the file"),
      },
      listApps: {
        running: t("Checking your apps"),
        done: t("Checked your apps"),
        failed: t("Couldn't check your apps"),
      },
    };
    if (name) return labels[name];
    const tool = humanizeToolName(rawToolName(part)) || t("a tool");
    return {
      running: t("Working on {tool}", { tool }),
      done: t("Finished {tool}", { tool }),
      failed: t("Couldn't finish {tool}", { tool }),
    };
  };
}

function PhaseIcon({ phase }: { phase: OneToolPhase }) {
  const className = "mt-0.5 size-3.5 shrink-0";
  switch (phase) {
    case "running":
      return (
        <Loader2Icon className={cn(className, "motion-safe:animate-spin")} aria-hidden="true" />
      );
    case "done":
      return <CheckIcon className={className} aria-hidden="true" />;
    case "failed":
      return <AlertCircleIcon className={cn(className, "text-destructive")} aria-hidden="true" />;
    case "denied":
      return <BanIcon className={className} aria-hidden="true" />;
    default:
      return <CircleIcon className={className} aria-hidden="true" />;
  }
}

/** One tool call as a compact row: status, what it is, and its one detail. */
function StepRow({ part, live }: { part: OneToolPart; live: boolean }) {
  const t = useExtracted();
  const labels = useToolLabels();
  const phase = oneToolPhase(part, live);
  const label = labels(part);
  const name = oneToolName(part);
  const detail = oneToolDetail(name, part.input);
  const approved = needsPersonApproval(part) && part.approval?.approved === true;
  const text = phase === "done" ? label.done : phase === "failed" ? label.failed : label.running;
  const note =
    phase === "denied"
      ? t("Denied")
      : phase === "stopped"
        ? t("Not finished")
        : approved
          ? t("Approved")
          : null;
  return (
    <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <PhaseIcon phase={phase} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className={cn(phase === "failed" && "text-destructive")}>{text}</span>
          {note ? <span className="text-xs">· {note}</span> : null}
          {phase === "running" ? <span className="sr-only">{t("In progress")}</span> : null}
        </p>
        {detail ? (
          <p className={cn("truncate text-xs", detail.mono && "font-mono")} title={detail.text}>
            {detail.text}
          </p>
        ) : null}
        {phase === "failed" && part.errorText ? (
          <p className="text-xs break-words text-destructive">{part.errorText}</p>
        ) : null}
      </div>
    </div>
  );
}

/** A gated action waiting for the person: what One wants to do, Approve / Deny. */
function ApprovalCard({
  part,
  disabled,
  onRespond,
}: {
  part: OneToolPart;
  disabled: boolean;
  onRespond: (approvalId: string, approved: boolean) => void;
}) {
  const t = useExtracted();
  const labels = useToolLabels();
  const [answered, setAnswered] = useState(false);
  const approval = part.approval;
  if (!approval) return null;
  const name = oneToolName(part);
  const detail = oneToolDetail(name, part.input);
  const target = name === "callApp" ? callAppTarget(part.input) : null;
  const args = name === "callApp" ? callAppArguments(part.input) : null;
  const answer = (approved: boolean) => {
    setAnswered(true);
    onRespond(approval.id, approved);
  };
  return (
    <section
      aria-label={t("Approval needed")}
      className="flex flex-col gap-3 rounded-card border border-amber-500/40 bg-amber-500/5 p-4 text-sm dark:border-amber-400/30"
    >
      <header className="flex items-center gap-2 font-medium">
        <ShieldQuestionIcon className="size-4 shrink-0" aria-hidden="true" />
        {t("One needs your approval")}
      </header>
      <div className="flex min-w-0 flex-col gap-1">
        <p>{labels(part).running}</p>
        {target?.tool ? (
          <p className="font-mono text-xs break-all text-muted-foreground">{target.tool}</p>
        ) : null}
        {detail ? (
          <p
            className={cn(
              "text-muted-foreground",
              detail.mono ? "font-mono text-xs break-all" : "break-words",
            )}
          >
            {detail.text}
          </p>
        ) : null}
        {args ? (
          <details className="text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              {t("Details")}
            </summary>
            <pre className="mt-1 max-h-48 overflow-auto rounded-field bg-foreground/5 p-2 font-mono whitespace-pre-wrap">
              {args}
            </pre>
          </details>
        ) : null}
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || answered}
          onClick={() => answer(false)}
        >
          {t("Deny")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={disabled || answered}
          onClick={() => answer(true)}
        >
          {t("Approve")}
        </Button>
      </div>
    </section>
  );
}

function Divider({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      {children}
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  );
}

/**
 * One message of the conversation: the person's turn as a bubble on the right, One's turn
 * as prose with its steps and approval cards.
 */
export function OneMessageView({
  message,
  live,
  approvalsDisabled,
  onApprovalResponse,
}: {
  message: OneMessage;
  /** This message is the one being streamed now. */
  live: boolean;
  approvalsDisabled: boolean;
  onApprovalResponse: (approvalId: string, approved: boolean) => void;
}) {
  const t = useExtracted();
  const format = useFormatter();
  if (isContextReset(message)) {
    return <Divider>{t("Fresh start · One no longer sees the messages above")}</Divider>;
  }
  if (message.role === "system") return null;

  if (message.role === "user") {
    const text = message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim();
    if (!text) return null;
    return (
      <div className="flex w-full justify-end">
        <div className="max-w-[min(36rem,90%)] rounded-3xl bg-secondary px-4 py-2.5 text-sm text-secondary-foreground wrap-anywhere">
          <span className="sr-only">{t("You said:")} </span>
          <p className="whitespace-pre-wrap">{text}</p>
        </div>
      </div>
    );
  }

  const schedule = message.metadata?.schedule;
  const createdAt = message.metadata?.createdAt ? new Date(message.metadata.createdAt) : null;
  return (
    <article className="flex w-full min-w-0 flex-col gap-3" aria-label={t("One said")}>
      {schedule ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{t("From schedule: {name}", { name: schedule.name })}</span>
          {createdAt && !Number.isNaN(createdAt.getTime()) ? (
            <time dateTime={createdAt.toISOString()} className="shrink-0">
              · {format.dateTime(createdAt, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          ) : null}
        </p>
      ) : null}
      {message.parts.map((part, index) => {
        if (part.type === "text") {
          return part.text.trim() ? (
            <div key={index} className="min-w-0 text-sm">
              <MessageResponse isAnimating={live}>{part.text}</MessageResponse>
            </div>
          ) : null;
        }
        if (!isOneToolPart(part)) return null;
        const key = part.toolCallId ?? index;
        if (needsPersonApproval(part) && oneToolPhase(part, live) === "approval") {
          return (
            <ApprovalCard
              key={key}
              part={part}
              disabled={approvalsDisabled}
              onRespond={onApprovalResponse}
            />
          );
        }
        return <StepRow key={key} part={part} live={live} />;
      })}
    </article>
  );
}

/** Three dots while One has not written anything yet. */
export function OneTypingIndicator() {
  const t = useExtracted();
  return (
    <div role="status" aria-label={t("One is working")} className="flex w-fit items-center gap-1">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 rounded-full bg-foreground/60 motion-safe:animate-pulse"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </div>
  );
}
