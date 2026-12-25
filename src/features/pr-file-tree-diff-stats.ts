import { isPRFilesChangedPage } from "../lib/page-detect";
import { buildDiffStatsBadge, type DiffStats } from "../lib/diff-stats-badge";
import {
  fetchPRFileDiffSummaries,
  getClassicDirectoryTotals,
  saveClassicDirectoryTotals,
} from "../lib/github-api";
import { CACHE_TTL, type ClassicDirectoryTotal } from "../lib/messages";
import { parsePRFileDiffSummaries, type PRFileDiffSummary } from "../lib/pr-file-diff-summaries";

const BADGE_CLASS = "better-github-file-tree-diff-stats";
const TREE_SELECTOR = '#pr-file-tree, [class*="PullRequestFileTree-module__sidebar"], file-tree';
const DISPLAYED_LEVELS = ':is([aria-level="1"], [aria-level="2"], [aria-level="3"])';
const HEADER_SELECTOR = ".js-file-header[data-anchor]";
const DATA_SELECTOR = 'script[data-target="react-app.embeddedData"]';
const RELEVANT_SELECTOR = `${TREE_SELECTOR}, ${HEADER_SELECTOR}, ${DATA_SELECTOR}`;

let root: Element | null = null;
let observer: MutationObserver | null = null;
let frame: number | null = null;

interface DiffView {
  totals?: Map<string, DiffStats>;
  classic?: { totals: Map<string, DiffStats>; loading: boolean; dirty: boolean };
  source?: WeakRef<Node>;
  embeddedUntil?: number;
  pending?: Promise<PRFileDiffSummary[] | null>;
  attempts: number;
  refreshed: boolean;
}

// Keep only views visited within the current PR. Query parameters and hashes
// describe the UI; the path identifies the PR and selected commit range.
const views = new Map<string, DiffView>();
let prPath = "";
let active: DiffView | null = null;

export function cleanupPRFileTreeDiffStats(): void {
  views.clear();
  prPath = "";
  detachTree();
}

function currentView(): DiffView {
  const path = location.pathname;
  const pr = path.split("/", 5).join("/");
  if (pr !== prPath) {
    views.clear();
    prPath = pr;
  }
  let view = views.get(path);
  if (!view) {
    view = { attempts: 0, refreshed: false };
    views.set(path, view);
  }
  if (active !== view) {
    active = view;
    view.attempts = view.pending ? 1 : 0;
    // The worker may still have an older copy of a newly embedded diff.
    view.refreshed = Date.now() <= (view.embeddedUntil ?? 0);
  }
  return view;
}

function detachTree(): void {
  observer?.disconnect();
  observer = null;
  root = null;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  if (active !== views.get(location.pathname)) active = null;
  if (prPath && location.pathname !== prPath && !location.pathname.startsWith(prPath + "/")) {
    views.clear();
    prPath = "";
  }
  document.querySelectorAll(`.${BADGE_CLASS}`).forEach((badge) => badge.remove());
}

function updateBadge(container: Element, stats?: DiffStats): void {
  const existing = container.querySelector<HTMLElement>(`.${BADGE_CLASS}`);
  if (!stats) {
    existing?.remove();
    return;
  }
  const key = `${stats.additions}:${stats.deletions}`;
  if (existing?.dataset.stats === key) return;
  const badge = buildDiffStatsBadge(stats, BADGE_CLASS);
  badge.dataset.stats = key;
  if (existing) existing.replaceWith(badge);
  else container.append(badge);
}

function readDirectoryTotals(tree: Element, view: DiffView): Map<string, DiffStats> | undefined {
  const path = location.pathname;
  const app = tree.closest("react-app");
  const source =
    app?.getAttribute("initial-path")?.split(/[?#]/, 1)[0] === path
      ? app.querySelector(DATA_SELECTOR)?.firstChild
      : null;
  // The initial payload can stay mounted across multiple PR tab visits.
  if (source?.textContent && source !== view.source?.deref()) {
    view.source = new WeakRef(source);
    const entries = parsePRFileDiffSummaries(source.textContent);
    if (entries) {
      view.totals = totalByDirectory(entries);
      view.embeddedUntil = Date.now() + CACHE_TTL;
      view.refreshed = true;
      view.pending = undefined;
    }
  }

  // Show the cached totals while the worker checks freshness. A request can
  // finish on a different tab, but only the active view may update the tree.
  if (!view.refreshed && !view.pending && view.attempts < 2) {
    view.attempts++;
    const request = fetchPRFileDiffSummaries(path);
    view.pending = request;
    void request.then((entries) => {
      if (view.pending !== request || views.get(path) !== view) return;
      view.pending = undefined;
      if (!entries) return;
      view.totals = totalByDirectory(entries);
      view.refreshed = true;
      if (active === view && location.pathname === path) updateStats();
    });
  }
  return view.totals;
}

function totalByDirectory(entries: PRFileDiffSummary[]): Map<string, DiffStats> {
  const directoryTotals = new Map<string, DiffStats>();
  for (const { path, linesAdded, linesDeleted } of entries) {
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
      const directory = path.slice(0, slash);
      const total = directoryTotals.get(directory) ?? {
        additions: 0,
        deletions: 0,
        changedFiles: null,
      };
      total.additions += linesAdded;
      total.deletions += linesDeleted;
      directoryTotals.set(directory, total);
    }
  }
  return directoryTotals;
}

function updateClassicTree(tree: Element, view: DiffView): void {
  const files = new Map<string, DiffStats>();
  for (const header of document.querySelectorAll(HEADER_SELECTOR)) {
    const match = header
      .querySelector(".file-info .sr-only")
      ?.textContent?.match(/([\d,]+) additions?\s*&\s*([\d,]+) deletions?/);
    if (match)
      files.set(`#${header.getAttribute("data-anchor")}`, {
        additions: Number(match[1].replaceAll(",", "")),
        deletions: Number(match[2].replaceAll(",", "")),
        changedFiles: null,
      });
  }
  const cache = view.classic ?? {
    totals: new Map<string, DiffStats>(),
    loading: false,
    dirty: false,
  };
  const fresh: ClassicDirectoryTotal[] = [];
  let incomplete = false;
  let usingCache = false;
  for (const folder of tree.querySelectorAll(
    `[data-tree-entry-type="directory"]${DISPLAYED_LEVELS}`,
  )) {
    const button = folder.querySelector(":scope > button.ActionList-content");
    if (!button) continue;
    const links = folder.querySelectorAll('[data-tree-entry-type="file"] > a[href^="#diff-"]');
    const anchors = Array.from(links, (link) => link.getAttribute("href")!);
    const total = { additions: 0, deletions: 0, changedFiles: null };
    let counted = 0;
    for (const anchor of anchors) {
      const stats = files.get(anchor);
      if (!stats) break;
      total.additions += stats.additions;
      total.deletions += stats.deletions;
      counted++;
    }
    // Classic headers load lazily. Restore only a complete total for the same files.
    const key = anchors.join(" ");
    const cached = cache.totals.get(key);
    if (counted && counted === anchors.length) {
      fresh.push([key, total.additions, total.deletions]);
      if (cached?.additions !== total.additions || cached.deletions !== total.deletions) {
        cache.totals.set(key, total);
        cache.dirty = true;
      }
    } else {
      incomplete = true;
      if (cached) usingCache = true;
    }
    updateBadge(button, cache.totals.get(key));
  }

  // Classic tabs can load a new document, so the in-page cache may be cold.
  const path = location.pathname;
  if (incomplete && !view.classic) {
    cache.loading = true;
    void getClassicDirectoryTotals(path).then((saved) => {
      if (views.get(path) !== view) return;
      cache.loading = false;
      for (const [key, additions, deletions] of saved) {
        if (!cache.totals.has(key))
          cache.totals.set(key, { additions, deletions, changedFiles: null });
      }
      if (active === view && location.pathname === path) updateStats();
    });
  }
  if (incomplete || fresh.length) view.classic = cache;
  // Never overwrite a still-useful snapshot or renew the lifetime of stale totals.
  if (cache.dirty && !cache.loading && !usingCache && fresh.length) {
    cache.dirty = false;
    void saveClassicDirectoryTotals(path, fresh);
  }
}

function updateStats(): void {
  if (!isPRFilesChangedPage()) {
    detachTree();
    return;
  }
  const tree = document.querySelector(TREE_SELECTOR);
  if (!tree) return;
  const view = currentView();
  if (tree.matches("file-tree")) {
    updateClassicTree(tree, view);
    return;
  }
  const directoryTotals = readDirectoryTotals(tree, view);
  for (const folder of tree.querySelectorAll(
    `li[role="treeitem"][aria-expanded]${DISPLAYED_LEVELS}`,
  )) {
    const label = folder.firstElementChild?.querySelector('[class*="TreeViewItemContentText"]');
    if (label) updateBadge(label, directoryTotals?.get(folder.id));
  }
}

export function injectPRFileTreeDiffStats(): void {
  if (!isPRFilesChangedPage()) {
    detachTree();
    return;
  }
  const nextRoot = document.querySelector("main");
  if (root !== nextRoot) {
    detachTree();
    root = nextRoot;
    if (!root) return;
    observer = new MutationObserver((mutations) => {
      if (frame !== null) return;
      const relevant = mutations.some((mutation) => {
        const target =
          mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        if (target?.closest(`.${BADGE_CLASS}`)) return false;
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        if (
          mutation.addedNodes.length &&
          nodes.every((node) => node instanceof Element && node.matches(`.${BADGE_CLASS}`))
        )
          return false;
        return (
          target?.closest(RELEVANT_SELECTOR) ||
          nodes.some(
            (node) =>
              node instanceof Element &&
              (node.matches(RELEVANT_SELECTOR) || node.querySelector(RELEVANT_SELECTOR)),
          )
        );
      });
      if (!relevant) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        updateStats();
      });
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  }
  updateStats();
}
