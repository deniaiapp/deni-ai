import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useExtracted } from "use-intl";
import { DesktopDownloadPicker } from "@/components/desktop/desktop-download-picker";
import type {
  DesktopDownloads,
  DesktopRelease,
  DesktopReleaseAsset,
} from "@/components/desktop/types";
import { getExtracted } from "@deniai/i18n/extracted";
import { routeIntl } from "@/i18n/messages";
import { pageHead } from "@/lib/seo";

type GitHubRelease = {
  assets: DesktopReleaseAsset[];
  draft: boolean;
  html_url: string;
  prerelease: boolean;
  tag_name: string;
};

/**
 * The Flixa repository also tags its CLI, VS Code extension and Zed agent; the desktop
 * app's tags start with this.
 */
const TAG_PREFIX = "app-v";
const RELEASES_URL = "https://github.com/deniaiapp/flixa/releases";
const INSTALL_GUIDE_URL = "https://github.com/deniaiapp/flixa/blob/main/apps/app/INSTALL.md";
const SOURCE_URL = "https://github.com/deniaiapp/flixa/tree/main/apps/app";

function toRelease(release: GitHubRelease): DesktopRelease {
  return {
    version: release.tag_name.slice(TAG_PREFIX.length),
    releaseUrl: release.html_url,
    assets: release.assets,
  };
}

const NO_DOWNLOADS: DesktopDownloads = {
  latestRelease: { version: null, releaseUrl: RELEASES_URL, assets: [] },
  prerelease: null,
  releasesUrl: RELEASES_URL,
};

/** GitHub release lookups are rate limited; reuse one answer per server instance. */
const DOWNLOADS_CACHE_TTL_MS = 360 * 1000;
const DOWNLOADS_FAILURE_CACHE_TTL_MS = 30 * 1000;
let downloadsCache: { expiresAt: number; value: Promise<DesktopDownloads> } | null = null;

async function getFlixaAppDownloads(): Promise<{ ok: boolean; downloads: DesktopDownloads }> {
  try {
    const response = await fetch(
      "https://api.github.com/repos/deniaiapp/flixa/releases?per_page=50",
      {
        headers: { Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!response.ok) {
      return { ok: false, downloads: NO_DOWNLOADS };
    }

    const releases = ((await response.json()) as GitHubRelease[]).filter(
      (release) => !release.draft && release.tag_name.startsWith(TAG_PREFIX),
    );
    // Newest first. A pre-release is offered only while it is newer than the stable release.
    const newest = releases[0];
    const latest = releases.find((release) => !release.prerelease);
    const prerelease = newest?.prerelease ? newest : undefined;
    return {
      ok: true,
      downloads: {
        latestRelease: latest ? toRelease(latest) : NO_DOWNLOADS.latestRelease,
        prerelease: prerelease ? toRelease(prerelease) : null,
        releasesUrl: RELEASES_URL,
      },
    };
  } catch {
    return { ok: false, downloads: NO_DOWNLOADS };
  }
}

const getFlixaAppDownloadsFn = createServerFn({ method: "GET" }).handler(() => {
  const now = Date.now();
  if (!downloadsCache || downloadsCache.expiresAt <= now) {
    const entry: { expiresAt: number; value: Promise<DesktopDownloads> } = {
      expiresAt: now + DOWNLOADS_CACHE_TTL_MS,
      value: getFlixaAppDownloads().then((result) => {
        if (!result.ok && downloadsCache === entry) {
          entry.expiresAt = Date.now() + DOWNLOADS_FAILURE_CACHE_TTL_MS;
        }
        return result.downloads;
      }),
    };
    downloadsCache = entry;
  }
  return downloadsCache.value;
});

export const Route = createFileRoute("/{-$locale}/flixa-app")({
  loader: () => getFlixaAppDownloadsFn(),
  head: ({ match }) => {
    const intl = routeIntl(match.context.intl);
    const t = getExtracted(intl);
    const title = t("Flixa App — desktop app for coding agents");
    const description = t(
      "Download Flixa App for Windows, macOS and Linux: one desktop app for Flixa, Claude Code, Codex and your own API keys. Open source, no telemetry.",
    );

    return pageHead({
      title,
      description,
      alternates: { path: "/flixa-app", locale: intl.locale },
      openGraph: {
        title: `${title} — Deni AI`,
        description,
      },
      twitter: {
        title: `${title} — Deni AI`,
        description,
      },
    });
  },
  component: FlixaAppPage,
});

function FlixaAppPage() {
  const t = useExtracted();
  const downloads = Route.useLoaderData();
  const version = downloads.latestRelease.version ?? downloads.prerelease?.version ?? null;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Deni AI Flixa App",
    alternateName: ["Flixa App", "Flixa desktop app"],
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Windows, macOS, Linux",
    url: "https://deniai.app/flixa-app",
    downloadUrl: "https://deniai.app/flixa-app",
    ...(version ? { softwareVersion: version } : {}),
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    description:
      "Open-source desktop app for coding agents: Flixa, Claude Code, Codex, ACP agents and API keys in one place. No telemetry.",
  };

  const features = [
    t("Use Deni AI Flixa, Claude Code, Codex, ACP agents or your own API keys, one per thread."),
    t("Every risky step is shown for approval, with four approval modes."),
    t("See what each turn changed, and rewind a thread together with its files."),
    t(
      "No telemetry: no analytics or crash reports. It checks for updates by itself only if you turn that on.",
    ),
  ];

  const install = [
    {
      id: "windows",
      name: "Windows",
      steps: [
        t("Run the downloaded .exe installer."),
        t("When “Windows protected your PC” appears, click “More info”, then “Run anyway”."),
        t("Follow the installer."),
      ],
    },
    {
      id: "macos",
      name: "macOS",
      steps: [
        t("Open the .dmg and drag Deni AI Flixa App into Applications."),
        t("Open the app once. macOS says it could not verify the app and does not open it."),
        t(
          "Open System Settings → Privacy & Security, scroll to Security, and click “Open Anyway”. On macOS 14 and earlier, right-click the app and choose Open instead.",
        ),
      ],
    },
    {
      id: "linux",
      name: "Linux",
      steps: [
        t("Make the AppImage executable: chmod +x Flixa-App-*.AppImage"),
        t(
          "Run it. AppImages need FUSE 2 (libfuse2 on Debian and Ubuntu); without it, add --appimage-extract-and-run.",
        ),
      ],
    },
  ];

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6 md:py-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <h1 className="text-3xl font-semibold text-balance">
        Flixa App
        {version ? (
          <>
            {" "}
            <span className="align-middle text-sm font-medium text-muted-foreground">
              {version}
            </span>
          </>
        ) : null}
      </h1>
      <p className="mt-4 max-w-[60ch] text-base text-muted-foreground">
        {t(
          "An open-source desktop app for coding agents. Open a project folder, start a thread, and let an agent read, edit and run commands in it, with every risky step shown for approval.",
        )}
      </p>

      <DesktopDownloadPicker downloads={downloads} />

      <section aria-labelledby="flixa-app-install" className="mt-12">
        <h2 id="flixa-app-install" className="text-lg font-semibold">
          {t("Install")}
        </h2>
        <p className="mt-3 max-w-[65ch] text-sm text-muted-foreground">
          {t(
            "The app is not signed with a paid developer certificate, so Windows and macOS ask before they open it the first time. These are the normal steps for an app you chose to trust.",
          )}
        </p>
        <div className="mt-6 space-y-8">
          {install.map((platform) => (
            <div key={platform.id}>
              <h3 className="text-sm font-semibold">{platform.name}</h3>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
                {platform.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-muted-foreground">
          {t("Each release lists the SHA-256 of its files in SHA256SUMS.txt.")}{" "}
          <a
            href={INSTALL_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("Read the full install guide")}
          </a>
        </p>
      </section>

      <section aria-labelledby="flixa-app-features" className="mt-12">
        <h2 id="flixa-app-features" className="text-lg font-semibold">
          {t("What it does")}
        </h2>
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm">
          {features.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted-foreground">
          {t(
            "From version 0.15.0, you can update the app from Settings › Updates. To update an older version, install a newer release over the one you have. Your threads and settings stay either way.",
          )}{" "}
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("Source code on GitHub")}
          </a>
        </p>
      </section>
    </main>
  );
}
