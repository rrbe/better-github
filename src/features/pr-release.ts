import { fetchPRRelease } from "../lib/github-api";
import { t } from "../lib/i18n";
import type { PRMerge } from "../lib/messages";
import { getPRNumber, getRepoInfo, type RepoInfo } from "../lib/page-detect";
import { isReactReady } from "../lib/react-ready";
import { TAG_ICON } from "./commit-tags";

const BADGE = "better-github-pr-release";
const HEADER = '[data-component="PageHeader.Description"], .gh-header-meta';
let current: { status: Element; path: string; observer: IntersectionObserver } | null = null;

function readMerge(status: Element, number: number): PRMerge | undefined {
  const app = status.closest("react-app");
  if (app?.getAttribute("initial-path")?.split("?")[0] !== location.pathname) return;
  const data = app.querySelector('script[data-target="react-app.embeddedData"]')?.textContent;
  if (!data) return;
  try {
    const pr = JSON.parse(data)?.payload?.pullRequestsLayoutRoute?.pullRequest;
    if (pr?.number === number && pr.mergeCommitSha && pr.mergedTime) {
      return { sha: pr.mergeCommitSha, mergedAt: pr.mergedTime };
    }
  } catch {
    // The worker can read the merge from the PR API when page data is unavailable.
    return;
  }
}

export function cleanupPRRelease(): void {
  current?.observer.disconnect();
  current = null;
}

export function injectPRRelease(): void {
  const number = getPRNumber();
  if (!number) {
    cleanupPRRelease();
    return;
  }
  const info = getRepoInfo();
  // The sticky header repeats the status in a compact layout.
  const status = document.querySelector(
    '[data-component="PageHeader.Description"] [data-status="pullMerged"], .gh-header-meta .State--merged',
  );
  if (!info || !status || !isReactReady(status)) {
    cleanupPRRelease();
    return;
  }
  const path = location.pathname;
  if (current?.status === status && current.path === path) return;
  cleanupPRRelease();
  status.closest(HEADER)?.querySelector(`.${BADGE}`)?.remove();
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting || current?.observer !== observer) return;
    observer.disconnect();
    void showRelease(info, number, current);
  });
  current = { status, path, observer };
  observer.observe(status);
}

async function showRelease(info: RepoInfo, number: number, request: NonNullable<typeof current>) {
  const { status, path } = request;
  const tag = await fetchPRRelease(info.owner, info.repo, number, readMerge(status, number));
  if (!tag || current !== request || !status.isConnected || path !== location.pathname) return;

  const time = status.closest(HEADER)?.querySelector("relative-time");
  if (!time) return;
  const slot = document.createElement("span");
  slot.className = BADGE;
  const link = document.createElement("a");
  link.href = `/${info.owner}/${info.repo}/releases/tag/${encodeURIComponent(tag)}`;
  link.title = t("firstPRRelease", tag);
  link.setAttribute("aria-label", link.title);
  link.innerHTML = TAG_ICON;
  link.dataset.tag = tag;
  slot.append(link);
  time.after(slot);
}
