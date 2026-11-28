import { describe, expect, it } from "vitest";
import { parseDownloadOptions } from "./desktop-download-picker";

const asset = (name: string) => ({
  name,
  browser_download_url: `https://example.com/${name}`,
});

describe("parseDownloadOptions", () => {
  it("reads Deni AI Desktop's file names", () => {
    const options = parseDownloadOptions(
      [
        "Deni.AI_0.4.0_windows_x64-setup.exe",
        "Deni.AI_0.4.0_windows_x64-setup.exe.sig",
        "Deni.AI_0.4.0_darwin_aarch64.dmg",
        "Deni.AI_0.4.0_darwin_aarch64.app.tar.gz",
        "Deni.AI_0.4.0_linux_amd64.deb",
        "latest.json",
      ].map(asset),
    );
    expect(options.map(({ os, arch, format }) => `${os} ${arch} ${format}`)).toEqual([
      "windows x64 .exe",
      "macos arm64 .dmg",
      "linux x64 .deb",
    ]);
  });

  it("reads Flixa App's file names", () => {
    const options = parseDownloadOptions(
      [
        "Flixa-App-0.1.0-beta.1-linux-x86_64.AppImage",
        "Flixa-App-0.1.0-beta.1-mac-arm64.dmg",
        "Flixa-App-0.1.0-beta.1-mac-x64.dmg",
        "Flixa-App-0.1.0-beta.1-win-x64.exe",
        "SHA256SUMS.txt",
      ].map(asset),
    );
    expect(options.map(({ os, arch, format }) => `${os} ${arch} ${format}`)).toEqual([
      "windows x64 .exe",
      "macos arm64 .dmg",
      "macos x64 .dmg",
      "linux x64 AppImage",
    ]);
    expect(options[0]?.href).toBe("https://example.com/Flixa-App-0.1.0-beta.1-win-x64.exe");
  });
});
