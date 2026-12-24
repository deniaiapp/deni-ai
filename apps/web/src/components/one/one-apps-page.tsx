import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronRight as ChevronRightIcon,
  ExternalLinkIcon,
  LogIn as LogInIcon,
  Plus as PlusIcon,
  SearchIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useExtracted, useLocale } from "use-intl";
import {
  ONE_CATALOG_CATEGORIES,
  type OneCatalogCategory,
  type OneCatalogEntry,
  type OneConnection,
  type OneConnectionInput,
} from "@deniai/one/contract";
import { Badge } from "@deniai/ui/components/badge";
import { Button } from "@deniai/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@deniai/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@deniai/ui/components/field";
import { Input } from "@deniai/ui/components/input";
import {
  PageSection,
  PageSectionContent,
  PageSectionDescription,
  PageSectionHeader,
  PageSectionTitle,
} from "@deniai/ui/components/page-section";
import { Spinner } from "@deniai/ui/components/spinner";
import { Switch } from "@deniai/ui/components/switch";
import { useRouter, useSearchParams } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  oneFetch,
  oneKeys,
  useOneCache,
  useOneConnections,
  useOneConnectionTools,
  useOneErrorText,
  type OneConnectionsData,
} from "./one-api";
import { OneConfirmButton } from "./one-confirm";
import { OneLoadError, OneLoading, OnePage, OneStateGate } from "./one-page";

type ConnectionResult = { connection: OneConnection; authorizeUrl?: string };

/** Leaves for the app's sign-in page; only web addresses are followed. */
function goToAuthorize(url: string) {
  try {
    const target = new URL(url, window.location.origin);
    if (target.protocol !== "https:" && target.protocol !== "http:") return false;
    window.location.assign(target.toString());
    return true;
  } catch {
    return false;
  }
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function useConnectionsCache() {
  const cache = useOneCache();
  return {
    upsert: (connection: OneConnection) =>
      cache.setConnections((data) => ({
        ...data,
        connections: data.connections.some((item) => item.id === connection.id)
          ? data.connections.map((item) => (item.id === connection.id ? connection : item))
          : [...data.connections, connection],
      })),
    remove: (id: string) =>
      cache.setConnections((data) => ({
        ...data,
        connections: data.connections.filter((item) => item.id !== id),
      })),
  };
}

/** The tools of a connected app, each with its "always allow" switch. */
function ConnectionTools({ connection }: { connection: OneConnection }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const connections = useConnectionsCache();
  const tools = useOneConnectionTools(connection.id, true);
  const allow = useMutation({
    mutationFn: (alwaysAllow: Record<string, boolean>) =>
      oneFetch<{ connection: OneConnection }>(`connections/${encodeURIComponent(connection.id)}`, {
        method: "PATCH",
        body: { alwaysAllow },
      }),
    onSuccess: (result) => connections.upsert(result.connection),
    onError: (error) => toast.error(errorText(error)),
  });
  if (tools.isPending) return <Spinner className="size-4" />;
  if (tools.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorText(tools.error)}
      </p>
    );
  }
  if (tools.data.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("This app offers no tools.")}</p>;
  }
  return (
    <ul className="flex flex-col">
      {tools.data.map((tool) => (
        <li
          key={tool.name}
          className="flex min-w-0 items-start gap-3 border-t py-2.5 first:border-t-0"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm break-words">{tool.title ?? tool.name}</span>
            {tool.title ? (
              <span className="font-mono text-xs break-all text-muted-foreground">{tool.name}</span>
            ) : null}
            {tool.description ? (
              <span className="line-clamp-2 text-xs text-muted-foreground">{tool.description}</span>
            ) : null}
          </div>
          {tool.readOnly ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("Only reads · never asks")}
            </span>
          ) : (
            <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {t("Always allow")}
              <Switch
                size="sm"
                checked={Boolean(connection.alwaysAllow[tool.name])}
                disabled={allow.isPending}
                aria-label={t("Always allow {tool} without asking", {
                  tool: tool.title ?? tool.name,
                })}
                onCheckedChange={(checked) =>
                  allow.mutate({ ...connection.alwaysAllow, [tool.name]: Boolean(checked) })
                }
              />
            </label>
          )}
        </li>
      ))}
    </ul>
  );
}

function ConnectionItem({ connection }: { connection: OneConnection }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const connections = useConnectionsCache();
  const [toolsOpen, setToolsOpen] = useState(false);
  const path = `connections/${encodeURIComponent(connection.id)}`;
  const onError = (error: unknown) => toast.error(errorText(error));
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      oneFetch<{ connection: OneConnection }>(path, { method: "PATCH", body: { enabled } }),
    onSuccess: (result) => connections.upsert(result.connection),
    onError,
  });
  const signIn = useMutation({
    mutationFn: () => oneFetch<{ authorizeUrl: string }>(`${path}/sign-in`, { method: "POST" }),
    onSuccess: (result) => {
      if (!goToAuthorize(result.authorizeUrl)) toast.error(errorText.byCode("connection_failed"));
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => oneFetch<{ ok: true }>(path, { method: "DELETE" }),
    onSuccess: () => connections.remove(connection.id),
    onError,
  });
  const enabled = toggle.isPending ? Boolean(toggle.variables) : connection.enabled;
  const toolsId = `one-app-tools-${connection.id}`;
  return (
    <li className="flex min-w-0 flex-col gap-3 border-t py-4 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium break-words">{connection.name}</h3>
            {connection.signedIn ? null : <Badge variant="outline">{t("Sign-in needed")}</Badge>}
          </div>
          <p className="truncate text-xs text-muted-foreground">{hostOf(connection.url)}</p>
        </div>
        <Switch
          checked={enabled}
          disabled={toggle.isPending}
          aria-label={t("Let One use {name}", { name: connection.name })}
          onCheckedChange={(checked) => toggle.mutate(Boolean(checked))}
        />
      </div>
      {connection.lastError ? (
        <p className="text-sm break-words text-destructive">
          {t("Last problem: {error}", { error: connection.lastError })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {connection.signedIn ? null : (
          <Button
            type="button"
            size="sm"
            disabled={signIn.isPending}
            onClick={() => signIn.mutate()}
          >
            <LogInIcon aria-hidden="true" />
            {t("Sign in")}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={toolsOpen}
          aria-controls={toolsId}
          onClick={() => setToolsOpen((open) => !open)}
        >
          <ChevronRightIcon
            className={cn("transition-transform", toolsOpen && "rotate-90")}
            aria-hidden="true"
          />
          {t("Tools and permissions")}
        </Button>
        <OneConfirmButton
          variant="ghost"
          size="sm"
          disabled={remove.isPending}
          title={t("Remove this app?")}
          description={t("One can no longer use {name}. You can connect it again later.", {
            name: connection.name,
          })}
          confirmLabel={t("Remove")}
          onConfirm={() => remove.mutate()}
        >
          {t("Remove")}
        </OneConfirmButton>
      </div>
      {toolsOpen ? (
        <div id={toolsId} className="rounded-card border px-3 py-1">
          <ConnectionTools connection={connection} />
        </div>
      ) : null}
    </li>
  );
}

function useCategoryLabels(): Record<OneCatalogCategory, string> {
  const t = useExtracted();
  return {
    communication: t("Communication"),
    productivity: t("Productivity"),
    development: t("Development"),
    data: t("Data"),
  };
}

function CatalogCard({
  entry,
  connected,
  pending,
  onConnect,
}: {
  entry: OneCatalogEntry;
  connected: boolean;
  pending: boolean;
  onConnect: () => void;
}) {
  const t = useExtracted();
  const locale = useLocale();
  const categories = useCategoryLabels();
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-card border p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{entry.name}</h3>
          <Badge variant="secondary">{categories[entry.category]}</Badge>
        </div>
        <p className="text-sm text-pretty text-muted-foreground">
          {locale === "ja" ? entry.description.ja : entry.description.en}
        </p>
      </div>
      <div className="mt-auto flex items-center gap-2">
        {connected ? (
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CheckIcon className="size-4" aria-hidden="true" />
            {t("Connected")}
          </span>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={onConnect}
            aria-label={t("Connect {name}", { name: entry.name })}
          >
            {t("Connect")}
          </Button>
        )}
        <a
          href={entry.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("About")}
          <ExternalLinkIcon className="size-3" aria-hidden="true" />
          <span className="sr-only">{t("(opens in a new tab)")}</span>
        </a>
      </div>
    </li>
  );
}

function CustomServerDialog({
  onClose,
  onAdd,
  pending,
  error,
}: {
  onClose: () => void;
  onAdd: (input: OneConnectionInput) => void;
  pending: boolean;
  error: string | null;
}) {
  const t = useExtracted();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const validUrl = /^https:\/\/\S+$/i.test(url.trim());
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Add a custom server")}</DialogTitle>
          <DialogDescription>
            {t(
              "Connect any remote MCP server by its address. Only add servers you trust: One sends them what a task needs.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || !validUrl) return;
            onAdd({
              name: name.trim(),
              url: url.trim(),
              ...(secret.trim() ? { secret: secret.trim() } : {}),
            });
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="one-app-name">{t("Name")}</FieldLabel>
              <Input
                id="one-app-name"
                value={name}
                maxLength={80}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="one-app-url">{t("Server address")}</FieldLabel>
              <Input
                id="one-app-url"
                type="url"
                inputMode="url"
                value={url}
                required
                spellCheck={false}
                placeholder="https://mcp.example.com/mcp"
                aria-invalid={url.trim() !== "" && !validUrl}
                onChange={(event) => setUrl(event.target.value)}
              />
              <FieldDescription>{t("Must start with https://")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="one-app-secret">{t("Access token (optional)")}</FieldLabel>
              <Input
                id="one-app-secret"
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
              <FieldDescription>
                {t(
                  "Sent as a bearer token. Leave it empty if the server uses sign-in or needs none.",
                )}
              </FieldDescription>
            </Field>
            {error ? <FieldError>{error}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={pending || !name.trim() || !validUrl}>
              {t("Add server")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Reads `?connected=<id>` / `?error=<message>` left by the sign-in redirect, once. */
function useSignInReturn() {
  const t = useExtracted();
  const cache = useOneCache();
  const router = useRouter();
  const params = useSearchParams();
  const connected = params.get("connected");
  const error = params.get("error");
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || (connected === null && error === null)) return;
    handled.current = true;
    if (error !== null) {
      toast.error(
        error
          ? t("The app could not be connected: {message}", { message: error })
          : t("The app could not be connected."),
      );
    } else {
      toast.success(t("App connected. One can use it now."));
    }
    void cache.invalidate(oneKeys.connections);
    router.replace("/one/apps");
  }, [connected, error, t, cache, router]);
}

function AppsContent({ data }: { data: OneConnectionsData }) {
  const t = useExtracted();
  const errorText = useOneErrorText();
  const connections = useConnectionsCache();
  const categories = useCategoryLabels();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<OneCatalogCategory | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (input: OneConnectionInput) =>
      oneFetch<ConnectionResult>("connections", { body: input }),
    onSuccess: (result, input) => {
      connections.upsert(result.connection);
      if (result.authorizeUrl && goToAuthorize(result.authorizeUrl)) return;
      setCustomOpen(false);
      if (result.authorizeUrl) toast.error(errorText.byCode("connection_failed"));
      else if (result.connection.signedIn) {
        toast.success(t("{name} is connected.", { name: result.connection.name }));
      } else if (!input.catalogId) {
        toast.info(t("Added. Sign in to finish connecting it."));
      }
    },
    onError: (error, input) => {
      if (input.catalogId) toast.error(errorText(error));
      else setCustomError(errorText(error));
    },
  });

  const connectedCatalog = new Set(data.connections.flatMap((item) => item.catalogId ?? []));
  const needle = query.trim().toLowerCase();
  const entries = data.catalog.filter(
    (entry) =>
      (category === null || entry.category === category) &&
      (!needle ||
        `${entry.name} ${entry.description.en} ${entry.description.ja}`
          .toLowerCase()
          .includes(needle)),
  );
  const usedCategories = ONE_CATALOG_CATEGORIES.filter((item) =>
    data.catalog.some((entry) => entry.category === item),
  );
  const chip = (active: boolean) =>
    cn(
      "h-8 shrink-0 rounded-button px-3 text-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
      active && "bg-secondary font-medium text-foreground",
    );

  return (
    <>
      <PageSection layout="stacked">
        <PageSectionHeader>
          <PageSectionTitle>{t("Connected")}</PageSectionTitle>
          <PageSectionDescription>
            {t(
              "One asks before an app changes anything, unless you always allow that tool. Tools that only read never ask.",
            )}
          </PageSectionDescription>
        </PageSectionHeader>
        <PageSectionContent>
          {data.connections.length ? (
            <ul className="flex flex-col">
              {data.connections.map((connection) => (
                <ConnectionItem key={connection.id} connection={connection} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("No apps are connected yet. Pick one below.")}
            </p>
          )}
        </PageSectionContent>
      </PageSection>
      <PageSection layout="stacked">
        <PageSectionHeader>
          <PageSectionTitle>{t("Add an app")}</PageSectionTitle>
        </PageSectionHeader>
        <PageSectionContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative sm:w-64">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={query}
                aria-label={t("Search apps")}
                placeholder={t("Search apps")}
                className="pl-9"
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div
              role="group"
              aria-label={t("Category")}
              className="flex min-w-0 items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none]"
            >
              <button
                type="button"
                aria-pressed={category === null}
                className={chip(category === null)}
                onClick={() => setCategory(null)}
              >
                {t("All")}
              </button>
              {usedCategories.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={category === item}
                  className={chip(category === item)}
                  onClick={() => setCategory(item)}
                >
                  {categories[item]}
                </button>
              ))}
            </div>
          </div>
          {entries.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {entries.map((entry) => (
                <CatalogCard
                  key={entry.id}
                  entry={entry}
                  connected={connectedCatalog.has(entry.id)}
                  pending={add.isPending}
                  onConnect={() => add.mutate({ catalogId: entry.id })}
                />
              ))}
            </ul>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {data.catalog.length
                ? t("No app matches your search.")
                : t("No apps are offered on this server. You can add a custom server.")}
            </p>
          )}
        </PageSectionContent>
      </PageSection>
      <PageSection>
        <PageSectionHeader>
          <PageSectionTitle>{t("Custom server")}</PageSectionTitle>
          <PageSectionDescription>
            {t("Connect a remote MCP server that is not in the list.")}
          </PageSectionDescription>
        </PageSectionHeader>
        <PageSectionContent className="items-start">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setCustomError(null);
              setCustomOpen(true);
            }}
          >
            <PlusIcon aria-hidden="true" />
            {t("Add a custom server")}
          </Button>
        </PageSectionContent>
      </PageSection>
      {customOpen ? (
        <CustomServerDialog
          onClose={() => setCustomOpen(false)}
          pending={add.isPending}
          error={customError}
          onAdd={(input) => {
            setCustomError(null);
            add.mutate(input);
          }}
        />
      ) : null}
    </>
  );
}

function AppsLoader() {
  const connections = useOneConnections();
  useSignInReturn();
  if (connections.data) return <AppsContent data={connections.data} />;
  if (connections.isPending) return <OneLoading />;
  return <OneLoadError error={connections.error} onRetry={() => void connections.refetch()} />;
}

/** `/one/apps`: the apps (remote MCP servers) One can use, and the ones on offer. */
export function OneAppsPage() {
  const t = useExtracted();
  return (
    <OneStateGate>
      {() => (
        <OnePage
          title={t("Apps")}
          description={t(
            "Connect the services you use so One can read from them and act in them for you.",
          )}
        >
          <AppsLoader />
        </OnePage>
      )}
    </OneStateGate>
  );
}
