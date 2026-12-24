import type { OneFile } from "@deniai/one/contract";

/** The workspace of One's computer as a tree, from the API's flat list of paths. Pure. */

export type OneFileNode = { file: OneFile; children: OneFileNode[] };

function parentPath(path: string) {
  const at = path.lastIndexOf("/");
  return at === -1 ? "" : path.slice(0, at);
}

function cleanPath(path: string) {
  return path.replace(/^\/+|\/+$/g, "");
}

/**
 * Folders first, then names in order. A folder the list only implies (a file at
 * `reports/q3.md` without an entry for `reports`) is added.
 */
export function buildFileTree(files: OneFile[]): OneFileNode[] {
  const nodes = new Map<string, OneFileNode>();
  const roots: OneFileNode[] = [];

  const ensureDir = (path: string): OneFileNode | null => {
    if (!path) return null;
    const existing = nodes.get(path);
    if (existing) return existing;
    const node: OneFileNode = {
      file: { path, name: path.slice(path.lastIndexOf("/") + 1), type: "dir", size: null },
      children: [],
    };
    nodes.set(path, node);
    attach(node);
    return node;
  };
  const attach = (node: OneFileNode) => {
    const parent = ensureDir(parentPath(node.file.path));
    (parent ? parent.children : roots).push(node);
  };

  const sorted = files
    .map((file) => ({ ...file, path: cleanPath(file.path) }))
    .filter((file) => file.path)
    // Folders before the files inside them, so a listed folder is never synthesized twice.
    .toSorted((a, b) => Number(b.type === "dir") - Number(a.type === "dir"));
  for (const file of sorted) {
    const existing = nodes.get(file.path);
    if (existing) {
      // A synthesized folder gets the listed entry's data; duplicates are dropped.
      if (file.type === "dir") existing.file = file;
      continue;
    }
    const node: OneFileNode = { file, children: [] };
    nodes.set(file.path, node);
    attach(node);
  }

  const order = (list: OneFileNode[]) => {
    list.sort(
      (a, b) =>
        Number(b.file.type === "dir") - Number(a.file.type === "dir") ||
        a.file.name.localeCompare(b.file.name),
    );
    for (const node of list) order(node.children);
    return list;
  };
  return order(roots);
}

export function countFiles(nodes: OneFileNode[]): number {
  return nodes.reduce(
    (total, node) => total + (node.file.type === "file" ? 1 : countFiles(node.children)),
    0,
  );
}

/** `1.2 MB`-style size; null when the size is unknown. */
export function formatFileSize(size: number | null) {
  if (size === null || !Number.isFinite(size) || size < 0) return null;
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}
