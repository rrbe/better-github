import { isCommitsListPage, getRepoInfo, getPRNumber, type RepoInfo } from "../lib/page-detect";
import { fetchCommitDiffStats } from "../lib/github-api";
import { collectCommitRows } from "../lib/commit-dom";
import { MAIN_CONTENT_INNER_SELECTOR } from "../lib/list-view-dom";
import { buildDiffStatsBadge } from "../lib/diff-stats-badge";
import { clearSkeletons } from "../lib/info-row-skeleton";

const BADGE_CLASS = "better-github-commit-diff-stats";
let observer: IntersectionObserver | null = null;
let observed = new WeakMap<Element, string>();

export function cleanupCommitDiffStats(): void {
  if (!observer) return;
  observer.disconnect();
  observer = null;
  observed = new WeakMap();
}

async function showStats(info: RepoInfo, rows: Map<string, Element>): Promise<void> {
  const current = observer;
  const stats = await fetchCommitDiffStats(info.owner, info.repo, [...rows.keys()]);
  if (current !== observer) return;

  for (const stat of stats) {
    const row = rows.get(stat.sha);
    if (!row?.isConnected || row.querySelector(`.${BADGE_CLASS}`)) continue;
    if (current && observed.get(row) !== stat.sha) continue;
    const parent = row.querySelector(MAIN_CONTENT_INNER_SELECTOR) ?? row;
    parent.appendChild(buildDiffStatsBadge(stat, BADGE_CLASS));
  }
}

function observePRCommits(rows: Map<string, Element>): void {
  observer ??= new IntersectionObserver((entries, current) => {
    const info = getRepoInfo();
    if (!info || current !== observer) return;
    const visible = new Map<string, Element>();
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      current.unobserve(target);
      const sha = observed.get(target);
      if (sha && target.isConnected) visible.set(sha, target);
    }
    if (visible.size) void showStats(info, visible);
  });

  for (const [sha, row] of rows) {
    if (observed.get(row) === sha) continue;
    observed.set(row, sha);
    observer.observe(row);
  }
}

export async function injectCommitDiffStats(): Promise<void> {
  if (!isCommitsListPage()) {
    cleanupCommitDiffStats();
    return;
  }

  const info = getRepoInfo();
  if (!info) return;
  const rows = collectCommitRows(info.owner, info.repo);
  if (getPRNumber() !== null) {
    observePRCommits(rows);
    return;
  }

  cleanupCommitDiffStats();
  if (!rows.size) return;
  try {
    await showStats(info, rows);
  } finally {
    clearSkeletons("commitDiff");
  }
}
