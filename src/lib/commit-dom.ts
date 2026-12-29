// Commits list DOM helpers shared between commit-tags and commit-diff-stats.
import { getPRNumber } from "./page-detect";
import { isReactReady } from "./react-ready";

// Covers both classic GitHub DOM (<li>) and new React DOM (div.TimelineItem-body / div[data-testid]).
export const COMMIT_ROW_SELECTOR = "li, div.TimelineItem-body, div[data-testid]";

export function collectCommitRows(owner: string, repo: string): Map<string, Element> {
  const result = new Map<string, Element>();
  const app = document.querySelector('react-app[app-name="repo"]');
  if (app && !isReactReady(app)) return result;
  const pr = getPRNumber();
  const path = pr ? `pull/${pr}` : "commit";
  const prefix = `/${owner}/${repo}/${path}/`.toLowerCase();
  const shaPattern = pr ? /^(?:commits|changes)\/([0-9a-f]{40})$/ : /^([0-9a-f]{40})$/;
  const links = document.querySelectorAll<HTMLAnchorElement>(
    pr ? 'li[data-testid="commit-row-item"] a[href*="/pull/"]' : "a[href*='/commit/']",
  );
  for (const link of links) {
    const pathname = link.pathname.toLowerCase();
    if (link.origin !== location.origin || !pathname.startsWith(prefix)) continue;
    const suffix = pathname.slice(prefix.length);
    const sha = shaPattern.exec(suffix)?.[1];
    if (!sha || result.has(sha)) continue;
    const container = link.closest(COMMIT_ROW_SELECTOR) || link.parentElement;
    if (!container) continue;
    result.set(sha, container);
  }
  return result;
}
