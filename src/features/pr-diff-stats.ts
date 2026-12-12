import { collectPRRows } from "../lib/pr-list-dom";
import { isPRListPage, getRepoInfo } from "../lib/page-detect";
import { attachHoverPreview } from "../lib/list-popover";
import type { PRFileDiffSummary } from "../lib/pr-file-diff-summaries";
import { fetchPRDiffStats, fetchPRFilePreview } from "../lib/github-api";
import { insertInfoRowItem } from "../lib/info-row";
import { buildDiffStatsBadge } from "../lib/diff-stats-badge";
import { clearSkeletons } from "../lib/info-row-skeleton";
import { t } from "../lib/i18n";

const BADGE_CLASS = "better-github-diff-stats";
let previewsEnabled = false;
let previews = new WeakMap<HTMLElement, { load: () => Promise<Node[]>; detach?: () => void }>();

function updatePreviews(enabled: boolean): void {
  for (const host of document.querySelectorAll<HTMLElement>('[data-bg-info-row-item="diff"]')) {
    const preview = previews.get(host);
    if (!preview) continue;
    preview.detach?.();
    preview.detach = enabled ? attachHoverPreview(host, preview.load) : undefined;
  }
}

export function setPRFilePreviews(enabled: boolean): void {
  if (previewsEnabled === enabled) return;
  previewsEnabled = enabled;
  updatePreviews(enabled);
}

export function cleanupPRDiffStats(): void {
  if (previewsEnabled) updatePreviews(false);
  previews = new WeakMap();
}

async function fileLink(file: PRFileDiffSummary, changes: string): Promise<HTMLAnchorElement> {
  // Both GitHub diff views use the SHA-256 of the full path for file anchors.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(file.path));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const link = document.createElement("a");
  link.href = `${changes}#diff-${hash}`;
  link.className = "better-github-preview-file";
  const path = document.createElement("span");
  path.textContent = file.path;
  const stats = buildDiffStatsBadge(
    { additions: file.linesAdded, deletions: file.linesDeleted, changedFiles: null },
    "better-github-preview-file-stats",
  );
  stats.removeAttribute("title");
  link.append(path, stats);
  return link;
}

export async function injectPRDiffStats(): Promise<void> {
  if (!isPRListPage()) return;

  const info = getRepoInfo();
  if (!info) return;

  const prRows = new Map(
    [...collectPRRows(info.owner, info.repo)].filter(([, row]) => !row.querySelector(`.${BADGE_CLASS}`)),
  );
  const prNumbers = [...prRows.keys()];
  if (prNumbers.length === 0) return;

  try {
    const current = previews;
    const stats = await fetchPRDiffStats(info.owner, info.repo, prNumbers);
    if (current !== previews || stats.length === 0) return;

    const statsMap = new Map(stats.map((s) => [s.number, s]));

    for (const [prNumber, row] of prRows) {
      if (!row.isConnected) continue;
      const stat = statsMap.get(prNumber);
      if (!stat) continue;

      if (row.querySelector(`.${BADGE_CLASS}`)) continue;

      const link = document.createElement("a");
      link.href = `/${info.owner}/${info.repo}/pull/${prNumber}/changes`;
      const badge = buildDiffStatsBadge(stat, BADGE_CLASS);
      link.setAttribute("aria-label", `${badge.title}. ${t("prDiffStatsLinkHint")}`);
      badge.removeAttribute("title");
      link.appendChild(badge);
      const wrapper = document.createElement("span");
      wrapper.append(link);
      const load = async () => {
        const files = await fetchPRFilePreview(info.owner, info.repo, prNumber);
        const rows = await Promise.all(files.map((file) => fileLink(file, link.href)));
        if (files.length && stat.changedFiles > files.length) {
          const more = document.createElement("a");
          more.className = "better-github-review-popover-more";
          more.href = link.href;
          more.textContent = t("reviewMore", String(stat.changedFiles - files.length));
          rows.push(more);
        }
        return rows;
      };
      previews.set(wrapper, {
        load,
        detach: previewsEnabled ? attachHoverPreview(wrapper, load) : undefined,
      });
      insertInfoRowItem(row, "diff", wrapper);
    }
  } finally {
    clearSkeletons("prDiff");
  }
}
