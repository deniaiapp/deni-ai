import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  ChevronRight as ChevronRightIcon,
  DownloadIcon,
  FileText as FileTextIcon,
  Folder as FolderIcon,
  FolderOpen as FolderOpenIcon,
  Monitor as MonitorIcon,
  MonitorOff as MonitorOffIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useExtracted, useFormatter } from "use-intl";
import type { OneCommand, OneComputer, OneState } from "@deniai/one/contract";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@deniai/ui/components/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@deniai/ui/components/sheet";
import { Spinner } from "@deniai/ui/components/spinner";
import { cn } from "@/lib/utils";
import {
  oneFetch,
  oneFilePath,
  oneUrl,
  useOneCache,
  useOneComputer,
  useOneErrorText,
  useOneFile,
} from "./one-api";
import { buildFileTree, formatFileSize, type OneFileNode } from "./one-files";

const XL_QUERY = "(min-width: 1280px)";

function subscribeXl(onChange: () => void) {
  const media = window.matchMedia(XL_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** True on screens wide enough to dock the computer beside the conversation. */
function useIsXl() {
  return useSyncExternalStore(
    subscribeXl,
    () => window.matchMedia(XL_QUERY).matches,
    () => false,
  );
}

function StatusBadge({ status }: { status: OneComputer["status"] }) {
  const t = useExtracted();
  const label = status === "running" ? t("Running") : status === "paused" ? t("Paused") : t("Off");
  return (
    <Badge variant={status === "running" ? "default" : "outline"} role="status">
      <span className="sr-only">{t("Computer status:")} </span>
      {label}
    </Badge>
  );
}

function CommandItem({ command, open }: { command: OneCommand; open: boolean }) {
  const t = useExtracted();
  const format = useFormatter();
  const at = new Date(command.at);
  const failed = command.exitCode !== null && command.exitCode !== 0;
  return (
    <li className="flex min-w-0 flex-col gap-1.5 border-t py-3 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-start gap-2">
        <code className="min-w-0 flex-1 font-mono text-xs break-all">
          <span className="text-muted-foreground select-none" aria-hidden="true">
            ${" "}
          </span>
          {command.command}
        </code>
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {command.exitCode === null
            ? t("Running…")
            : failed
              ? t("Failed · exit {code}", { code: String(command.exitCode) })
              : t("exit {code}", { code: String(command.exitCode) })}
        </span>
      </div>
      {command.output.trim() ? (
        <details open={open} className="min-w-0 text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            {t("Output")}
            {Number.isNaN(at.getTime()) ? null : (
              <time dateTime={at.toISOString()}>
                {" "}
                · {format.dateTime(at, { timeStyle: "short" })}
              </time>
            )}
          </summary>
          <pre className="mt-1.5 max-h-56 overflow-auto rounded-field bg-foreground/5 p-2 font-mono whitespace-pre-wrap text-foreground">
            {command.output}
          </pre>
        </details>
      ) : null}
    </li>
  );
}

function FileTree({
  nodes,
  depth,
  onOpen,
}: {
  nodes: OneFileNode[];
  depth: number;
  onOpen: (path: string) => void;
}) {
  return (
    <ul className="flex min-w-0 flex-col">
      {nodes.map((node) => (
        <FileRow key={node.file.path} node={node} depth={depth} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function FileRow({
  node,
  depth,
  onOpen,
}: {
  node: OneFileNode;
  depth: number;
  onOpen: (path: string) => void;
}) {
  const t = useExtracted();
  const [expanded, setExpanded] = useState(depth === 0);
  const { file } = node;
  const indent = { paddingLeft: `${depth * 14 + 6}px` };
  const rowClass =
    "flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-button pr-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";
  if (file.type === "dir") {
    return (
      <li className="min-w-0">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={cn(rowClass, "w-full")}
          style={indent}
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90",
            )}
            aria-hidden="true"
          />
          {expanded ? (
            <FolderOpenIcon className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <FolderIcon className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{file.name}</span>
        </button>
        {expanded && node.children.length ? (
          <FileTree nodes={node.children} depth={depth + 1} onOpen={onOpen} />
        ) : null}
      </li>
    );
  }
  const size = formatFileSize(file.size);
  return (
    <li className="flex min-w-0 items-center gap-1">
      <button type="button" onClick={() => onOpen(file.path)} className={rowClass} style={indent}>
        <span className="size-3.5 shrink-0" aria-hidden="true" />
        <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{file.name}</span>
        {size ? (
          <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">
            {size}
          </span>
        ) : null}
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        nativeButton={false}
        render={
          <a
            href={oneUrl(oneFilePath(file.path, true))}
            download={file.name}
            aria-label={t("Download {name}", { name: file.name })}
          />
        }
      >
        <DownloadIcon aria-hidden="true" />
      </Button>
    </li>
  );
}

function FilePreview({ path, onClose }: { path: string | null; onClose: () => void }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const file = useOneFile(path);
  return (
    <Dialog open={path !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="pr-8 font-mono text-sm break-all">{path}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("A preview of this file in One's workspace.")}
          </DialogDescription>
        </DialogHeader>
        {file.isPending ? (
          <div className="flex h-32 items-center justify-center">
            <Spinner className="size-5" />
          </div>
        ) : file.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorText(file.error)}
          </p>
        ) : (
          <pre className="max-h-[60vh] overflow-auto rounded-field bg-foreground/5 p-3 font-mono text-xs whitespace-pre-wrap">
            {file.data.content || t("This file is empty.")}
          </pre>
        )}
        {path ? (
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<a href={oneUrl(oneFilePath(path, true))} download />}
            >
              <DownloadIcon aria-hidden="true" />
              {t("Download")}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 border-t px-4 py-4 first:border-t-0">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

/**
 * One's sandbox computer: whether it is on, the commands it ran and the files in its
 * workspace. Read-only apart from Stop; One drives the computer itself.
 */
function OneComputerContent({
  state,
  working,
  onClose,
}: {
  state: OneState;
  /** One is working now: the panel refreshes faster. */
  working: boolean;
  onClose: () => void;
}) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const cache = useOneCache();
  const available = state.capabilities.computer;
  const query = useOneComputer({ enabled: available, refetchInterval: working ? 3_000 : 15_000 });
  const [preview, setPreview] = useState<string | null>(null);
  const computer = query.data?.computer ?? state.computer;
  const tree = buildFileTree(query.data?.files ?? []);
  const commands = computer.commands.toReversed();
  const stop = useMutation({
    mutationFn: () => oneFetch<{ computer: OneComputer }>("computer", { body: { action: "stop" } }),
    onSuccess: (result) => {
      cache.setComputer(result.computer);
      cache.patchState({ computer: result.computer });
    },
    onError: (error) => toast.error(errorText(error)),
  });

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <MonitorIcon className="size-4 shrink-0" aria-hidden="true" />
        <h2 className="text-sm font-medium">{t("Computer")}</h2>
        {available ? <StatusBadge status={computer.status} /> : null}
        <div className="ml-auto flex items-center gap-1">
          {available && computer.status === "running" ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={stop.isPending}
              onClick={() => stop.mutate()}
            >
              <SquareIcon aria-hidden="true" />
              {t("Stop")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("Close the computer panel")}
            onClick={onClose}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      </header>
      {available ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {computer.status === "off" ? (
            <p className="px-4 pt-4 text-sm text-muted-foreground">
              {t(
                "The computer is off. One turns it on when a task needs a terminal or files, and it pauses by itself afterwards.",
              )}
            </p>
          ) : null}
          <PanelSection title={t("Recent commands")}>
            {commands.length ? (
              <ul className="flex min-w-0 flex-col">
                {commands.map((command, index) => (
                  <CommandItem
                    key={`${command.at}-${command.command}`}
                    command={command}
                    open={index === 0}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("No commands yet.")}</p>
            )}
          </PanelSection>
          <PanelSection title={t("Files")}>
            {query.isPending ? (
              <Spinner className="size-4" />
            ) : query.error ? (
              <p role="alert" className="text-sm text-destructive">
                {errorText(query.error)}
              </p>
            ) : tree.length ? (
              <div className="-mx-1.5">
                <FileTree nodes={tree} depth={0} onOpen={setPreview} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("The workspace is empty. Files One creates appear here.")}
              </p>
            )}
          </PanelSection>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <MonitorOffIcon className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">{t("The computer is not available")}</p>
          <p className="max-w-xs text-sm text-muted-foreground">
            {t(
              "This server has no sandbox configured, so One cannot run commands or keep files. Everything else works.",
            )}
          </p>
        </div>
      )}
      <FilePreview path={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/** The computer panel: docked on the right from `xl`, a sheet on smaller screens. */
export function OneComputerPanel({
  open,
  onOpenChange,
  state,
  working,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: OneState;
  working: boolean;
}) {
  const t = useExtracted();
  const docked = useIsXl();
  if (!open) return null;
  const content = (
    <OneComputerContent state={state} working={working} onClose={() => onOpenChange(false)} />
  );
  if (docked) {
    return (
      <aside aria-label={t("Computer")} className="flex w-[26rem] shrink-0 flex-col border-l">
        {content}
      </aside>
    );
  }
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetTitle className="sr-only">{t("Computer")}</SheetTitle>
        <SheetDescription className="sr-only">
          {t("The commands One ran and the files in its workspace.")}
        </SheetDescription>
        {content}
      </SheetContent>
    </Sheet>
  );
}
