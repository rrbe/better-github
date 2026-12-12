import { shortestFilePaths } from "../lib/file-paths";

const CLASSIC_LABEL = "a[href^='#diff-'] .ActionList-item-label";
const TREE_LABEL = '[class*="TreeViewItemContentText"]';

export function updatePRFilePaths(tree: Element): void {
  const files = new Map<HTMLElement, string>();
  if (tree.matches("file-tree")) {
    for (const item of tree.querySelectorAll('[data-tree-entry-type="file"]')) {
      const path = item.querySelector("[data-filterable-item-text]")?.textContent;
      const label = item.querySelector<HTMLElement>(CLASSIC_LABEL);
      if (path && label) files.set(label, path);
    }
  } else {
    for (const item of tree.querySelectorAll('li[role="treeitem"][id]:not([aria-expanded])')) {
      const label = item.querySelector<HTMLElement>(TREE_LABEL);
      if (label) files.set(label, item.id);
    }
  }

  const names = shortestFilePaths(files.values());
  for (const [label, path] of files) {
    const name = names.get(path)!;
    const prefix = name.slice(0, name.lastIndexOf("/") + 1);
    if (prefix === (label.dataset.bgDirectory ?? "")) continue;
    if (prefix) label.dataset.bgDirectory = prefix;
    else delete label.dataset.bgDirectory;
  }

  // The classic Conversations menu can abbreviate the beginning of a path.
  // Only shorten a label if its suffix identifies exactly one changed file.
  for (const label of document.querySelectorAll<HTMLElement>(
    ".js-conversations-menu-item .select-menu-item-text.color-fg-muted",
  )) {
    const text = label.textContent?.trim();
    if (!text || label.childElementCount) continue;
    let path = text;
    if (text.startsWith("...")) {
      const matches = [...names.keys()].filter((file) => file.endsWith(text.slice(3)));
      if (matches.length !== 1) continue;
      path = matches[0];
    }
    const name = names.get(path);
    if (name?.includes("/") && name !== text) {
      label.title = path;
      label.textContent = name;
    }
  }
}
