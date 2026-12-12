import { fetchActionFailure } from "../lib/github-api";
import { MAIN_CONTENT_INNER_SELECTOR } from "../lib/list-view-dom";
import { getRepoInfo } from "../lib/page-detect";
import { isReactReady } from "../lib/react-ready";

const FAILURE = "better-github-action-failure";
let observer: IntersectionObserver | null = null;
let observed = new WeakMap<Element, string>();

export function cleanupActionFailures(): void {
  if (!observer) return;
  observer.disconnect();
  observer = null;
  observed = new WeakMap();
}

async function showFailure(row: Element, owner: string, repo: string, runId: string) {
  const current = observer;
  const failure = await fetchActionFailure(owner, repo, runId);
  if (!failure || current !== observer || !row.isConnected || observed.get(row) !== runId) return;
  const link = document.createElement("a");
  link.className = FAILURE;
  link.href = `/${owner}/${repo}/actions/runs/${runId}/job/${failure.jobId}#step:${failure.number}:1`;
  link.textContent = `${failure.job} → ${failure.step}`;
  row.querySelector(MAIN_CONTENT_INNER_SELECTOR)?.append(link);
}

export function injectActionFailures(): void {
  if (!/^\/[^/]+\/[^/]+\/actions(?:\/workflows\/[^/]+)?\/?$/.test(location.pathname)) {
    cleanupActionFailures();
    return;
  }

  observer ??= new IntersectionObserver((entries, current) => {
    const repo = getRepoInfo();
    if (!repo) return;
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      current.unobserve(target);
      const runId = observed.get(target);
      if (runId) void showFailure(target, repo.owner, repo.repo, runId);
    }
  });

  for (const title of document.querySelectorAll<HTMLAnchorElement>(
    'li [data-listview-item-title-container] a[href*="/actions/runs/"]',
  )) {
    const row = title.closest("li")!;
    if (!isReactReady(row)) continue;
    const runId = title.pathname.match(/\/actions\/runs\/(\d+)$/)?.[1];
    if (!runId || !row.querySelector(".octicon-x-circle-fill")) {
      if (observed.delete(row)) {
        observer.unobserve(row);
        row.querySelector(`.${FAILURE}`)?.remove();
      }
      continue;
    }
    if (observed.get(row) === runId) continue;
    row.querySelector(`.${FAILURE}`)?.remove();
    observed.set(row, runId);
    observer.observe(row);
  }
}
