import type { RepoInfo } from "./page-detect";

// The repository dashboard preview renders a pull-requests React app. Detect
// the rendered DOM, since client-env feature flags can outlive SPA navigation.
export const PR_DASHBOARD_SELECTOR = 'react-app:is([app-name="pull-requests"], [app-name="repo"])';
export const PR_TITLE_SELECTOR = 'a[data-testid="listitem-title-link"]';
export const ISSUE_TITLE_SELECTOR =
  'li :is(h3, h4) a[href*="/issues/"], a[data-testid="issue-pr-title-link"]';
export const TRAILING_LABELS_SELECTOR = '[class*="trailingBadgesContainer"]';

export function isCompactPRRow(row: Element): boolean {
  return row.closest(`${PR_DASHBOARD_SELECTOR} [data-density="compact"]`) !== null;
}

export function getPRRowNumber(row: Element): number | null {
  const classic = row.id.match(/^issue_(\d+)$/);
  if (classic) return Number(classic[1]);

  const title = row.querySelector<HTMLAnchorElement>(PR_TITLE_SELECTOR);
  const match = title?.pathname.match(/^\/[^/]+\/[^/]+\/pull\/(\d+)\/?$/);
  return match ? Number(match[1]) : null;
}

export function collectIssueRows({ owner, repo }: RepoInfo): Map<number, Element> {
  const rows = new Map<number, Element>();
  const issuePath = `/${owner}/${repo}/issues/`.toLowerCase();
  for (const title of document.querySelectorAll<HTMLAnchorElement>(
    `${ISSUE_TITLE_SELECTOR}, [id^="issue_"]:not([id$="_link"]) a[id$="_link"]`,
  )) {
    if (title.origin !== location.origin || !title.pathname.toLowerCase().startsWith(issuePath))
      continue;
    const suffix = title.pathname.slice(issuePath.length);
    if (!/^\d+\/?$/.test(suffix)) continue;
    const row =
      title.closest("li") ?? title.parentElement?.closest('[id^="issue_"]:not([id$="_link"])');
    if (row) rows.set(Number(suffix.replace(/\/$/, "")), row);
  }
  return rows;
}

export function collectPRRows(owner: string, repo: string): Map<number, Element> {
  const rows = new Map<number, Element>();
  for (const row of document.querySelectorAll('[id^="issue_"]:not([id$="_link"])')) {
    const number = getPRRowNumber(row);
    if (number !== null) rows.set(number, row);
  }

  const pullPath = `/${owner}/${repo}/pull/`.toLowerCase();
  for (const title of document.querySelectorAll<HTMLAnchorElement>(
    `${PR_DASHBOARD_SELECTOR} ${PR_TITLE_SELECTOR}`,
  )) {
    const row = title.closest("li");
    if (!row || isCompactPRRow(row) || title.origin !== location.origin) continue;
    const number = getPRRowNumber(row);
    if (number !== null && title.pathname.toLowerCase() === `${pullPath}${number}`) {
      rows.set(number, row);
    }
  }
  return rows;
}
