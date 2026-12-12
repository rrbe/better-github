import { getRepoInfo, isIssueOrPRListPage, isPRListPage } from "../lib/page-detect";
import { collectIssueRows, collectPRRows } from "../lib/pr-list-dom";
import { isReactReady } from "../lib/react-ready";
import { t } from "../lib/i18n";

const COPY_CLASS = "better-github-number-copy";

export function injectNumberCopy(): void {
  if (!isIssueOrPRListPage()) return;
  const info = getRepoInfo();
  if (!info) return;
  const isPR = isPRListPage();
  const rows = isPR ? collectPRRows(info.owner, info.repo) : collectIssueRows(info);
  const titleKey = isPR ? "prNumberCopyTitle" : "issueNumberCopyTitle";

  for (const [number, row] of rows) {
    if (!isReactReady(row) || row.querySelector(`.${COPY_CLASS}`)) continue;
    const numberSpan = [...row.querySelectorAll("span")].find(
      (span) =>
        (span.textContent === `#${number}` || span.textContent === `${info.owner}/${info.repo}#${number}`) &&
        span.children.length === 0 &&
        !span.closest("a, button, h3"),
    );
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = numberSpan || walker.nextNode())) {
      // Match metadata only, never a number mentioned in the title or a label.
      if (node.parentElement?.closest("a, button, h3")) continue;
      const match = !numberSpan && node.textContent?.match(new RegExp(`^\\s*(#${number})(?=\\s|$)`));
      if (!numberSpan && !match) continue;

      const button = document.createElement("button");
      button.type = "button";
      button.className = COPY_CLASS;
      if (!numberSpan) button.textContent = `#${number}`;
      button.title = t(titleKey);
      button.setAttribute("aria-label", `${t(titleKey)}: ${number}`);
      let resetTimer: ReturnType<typeof setTimeout> | undefined;
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(String(number));
          button.classList.add("better-github-number-copied");
          button.title = t("copied");
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            button.classList.remove("better-github-number-copied");
            button.title = t(titleKey);
          }, 1500);
        } catch {
          // Keep the original appearance if clipboard access is denied.
        }
      });

      // Wrap only the number, preserving the surrounding metadata and spacing.
      if (numberSpan) {
        // React renders # and the number as separate text nodes. Keep both intact.
        numberSpan.classList.add("better-github-number-host");
        numberSpan.append(button);
      } else if (match) {
        const text = node as Text;
        const numberText = text.splitText(match[0].length - match[1].length);
        numberText.splitText(match[1].length);
        numberText.replaceWith(button);
      }
      break;
    }
  }
}
