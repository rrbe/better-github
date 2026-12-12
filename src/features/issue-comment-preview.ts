import { fetchIssueComment } from "../lib/github-api";
import { attachHoverPreview } from "../lib/list-popover";
import { getRepoInfo, isIssueOrPRListPage, isPRListPage } from "../lib/page-detect";
import { collectIssueRows } from "../lib/pr-list-dom";
import { isReactReady } from "../lib/react-ready";

const attached = new WeakMap<Element, () => void>();

export function cleanupIssueCommentPreviews(): void {
  for (const icon of document.querySelectorAll(".octicon-comment")) {
    const counter = icon.parentElement;
    if (!counter) continue;
    attached.get(counter)?.();
    attached.delete(counter);
  }
}

export function injectIssueCommentPreviews(): void {
  if (!isIssueOrPRListPage() || isPRListPage()) return;
  const info = getRepoInfo();
  if (!info) return;
  for (const [issue, row] of collectIssueRows(info)) {
    if (!isReactReady(row)) continue;
    const icon = row.querySelector(".octicon-comment");
    const counter = icon?.parentElement;
    if (!icon || !counter || attached.has(counter)) continue;
    const detach = attachHoverPreview(counter, async () => {
      const label = icon.getAttribute("aria-label") ?? counter.innerText;
      const count = Number(label.replace(/\D/g, ""));
      if (!count) return [];
      const comment = await fetchIssueComment(info.owner, info.repo, issue, count);
      if (!comment) return [];
      const link = document.createElement("a");
      link.className = "better-github-issue-comment";
      link.href = comment.url;
      const author = document.createElement("strong");
      author.textContent = comment.author ? `@${comment.author}` : "";
      const text = document.createElement("div");
      text.textContent = comment.text;
      link.append(author, text);
      return [link];
    });
    attached.set(counter, detach);
  }
}
