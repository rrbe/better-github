import { t } from "../lib/i18n";

function selectedLocation(): string | null {
  const lines = location.hash.match(/^#L(\d+)(?:-L(\d+))?$/);
  const root = document.querySelector<HTMLAnchorElement>('a[data-testid="breadcrumbs-repo-link"]');
  if (!lines || !root) return null;

  // The repository breadcrumb includes the complete ref, even for branches
  // containing slashes. Only the part after it belongs to the file path.
  const prefix =
    decodeURIComponent(root.pathname).replace(/^((?:\/[^/]+){2})\/tree\//, "$1/blob/") + "/";
  const path = decodeURIComponent(location.pathname);
  if (!path.startsWith(prefix)) return null;
  return `${path.slice(prefix.length)}:${lines[1]}${lines[2] ? `-${lines[2]}` : ""}`;
}

function addCopyItem(button: HTMLElement): void {
  const menu = document.querySelector('[data-testid="highlighted-line-menu"]');
  const permalink = menu?.querySelector<HTMLElement>('li[role="menuitem"]:nth-child(2)');
  if (!permalink || menu?.querySelector(".better-github-copy-location")) return;
  const location = selectedLocation();
  if (!location) return;

  const item = permalink.cloneNode(true) as HTMLElement;
  const label = item.querySelector('[data-component="ActionList.Item.Label"]');
  if (!label) return;
  item.classList.add("better-github-copy-location");
  item.removeAttribute("id");
  item.removeAttribute("aria-labelledby");
  item.removeAttribute("aria-keyshortcuts");
  item.tabIndex = -1;
  label.removeAttribute("id");
  label.textContent = t("copyFileLocation");
  item.title = location;
  item.addEventListener("click", async (event) => {
    event.stopPropagation();
    await navigator.clipboard.writeText(location);
    if (button.getAttribute("aria-expanded") === "true") button.click();
  });
  item.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      item.click();
    }
  });
  permalink.after(item);
}

export function setupFileLocationCopy(): void {
  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element) || !location.hash.startsWith("#L")) return;
      const button = event.target.closest<HTMLElement>(
        '[data-testid="highlighted-line-menu-button"]',
      );
      if (button) requestAnimationFrame(() => addCopyItem(button));
    },
    true,
  );
}
