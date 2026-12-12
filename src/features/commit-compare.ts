import { collectCommitRows } from "../lib/commit-dom";
import { t } from "../lib/i18n";
import { getRepoInfo, isCommitsListPage } from "../lib/page-detect";

const BUTTON = "better-github-commit-compare";
const COMPARE_ICON = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"
  fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="3" cy="3" r="1.75"/><circle cx="13" cy="13" r="1.75"/>
  <path d="M3 5v5a3 3 0 0 0 3 3h2m-2-2 2 2-2 2M13 11V6a3 3 0 0 0-3-3H8m2-2L8 3l2 2"/>
</svg>`;

let base: { sha: string; path: string } | null = null;

function updateButton(button: HTMLButtonElement): void {
  const sha = button.dataset.sha!;
  const short = sha.slice(0, 7);
  const selected = base?.sha === sha;
  const label = !base
    ? t("compareSelectBase", short)
    : selected
      ? t("compareCancel", short)
      : t("compareCommits", [base.sha.slice(0, 7), short]);
  button.title = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(selected));
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape") selectBase(null);
}

function selectBase(sha: string | null): void {
  base = sha ? { sha, path: listPath() } : null;
  if (base) document.addEventListener("keydown", onKeyDown);
  else document.removeEventListener("keydown", onKeyDown);
  document.querySelectorAll<HTMLButtonElement>(`.${BUTTON}`).forEach(updateButton);
}

// Pagination changes the cursor and can drop the trailing slash.
function listPath(): string {
  return location.pathname.replace(/\/$/, "");
}

export function cleanupCommitCompare(): void {
  if (base) selectBase(null);
}

export function injectCommitCompare(): void {
  if (base && base.path !== listPath()) cleanupCommitCompare();
  if (!isCommitsListPage()) return;
  const info = getRepoInfo();
  if (!info) return;

  for (const [sha, row] of collectCommitRows(info.owner, info.repo)) {
    const actions = row.querySelector('[data-testid="commit-row-browse-repo"]')?.parentElement;
    if (!actions || row.querySelector(`.${BUTTON}`)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = BUTTON;
    button.dataset.sha = sha;
    button.innerHTML = COMPARE_ICON;
    updateButton(button);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!base || base.sha === sha) {
        selectBase(base ? null : sha);
        return;
      }
      const from = base.sha;
      selectBase(null);
      location.assign(`/${info.owner}/${info.repo}/compare/${from}..${sha}`);
    });
    actions.before(button);
  }
}
