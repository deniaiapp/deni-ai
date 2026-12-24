import { describe, expect, it } from "vitest";
import type { OneFile } from "@deniai/one/contract";
import { buildFileTree, countFiles, formatFileSize, type OneFileNode } from "./one-files";

const file = (path: string, size = 10): OneFile => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1),
  type: "file",
  size,
});
const dir = (path: string): OneFile => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1),
  type: "dir",
  size: null,
});

function outline(nodes: OneFileNode[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${"  ".repeat(depth)}${node.file.name}${node.file.type === "dir" ? "/" : ""}`,
    ...outline(node.children, depth + 1),
  ]);
}

describe("buildFileTree", () => {
  it("nests paths, folders first", () => {
    const tree = buildFileTree([
      file("notes.md"),
      file("reports/q3.md"),
      dir("reports"),
      file("reports/2026/jan.csv"),
      dir("reports/2026"),
      file("a.txt"),
    ]);
    expect(outline(tree)).toEqual([
      "reports/",
      "  2026/",
      "    jan.csv",
      "  q3.md",
      "a.txt",
      "notes.md",
    ]);
    expect(countFiles(tree)).toBe(4);
  });

  it("adds folders the list only implies and drops duplicates", () => {
    const tree = buildFileTree([
      file("a/b/c.txt"),
      file("a/b/c.txt"),
      { ...file("a/d.txt"), path: "/a/d.txt/" },
    ]);
    expect(outline(tree)).toEqual(["a/", "  b/", "    c.txt", "  d.txt"]);
  });

  it("is empty for an empty workspace", () => {
    expect(buildFileTree([])).toEqual([]);
  });
});

describe("formatFileSize", () => {
  it("formats bytes", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(1023)).toBe("1023 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(20 * 1024 * 1024)).toBe("20 MB");
    expect(formatFileSize(null)).toBeNull();
  });
});
