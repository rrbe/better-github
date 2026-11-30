let currentButton: HTMLButtonElement | null = null;
let observer: IntersectionObserver | null = null;

export function cleanupFeedPagination(): void {
  observer?.disconnect();
  observer = null;
  currentButton = null;
}

export function observeFeedPagination(): void {
  const button =
    location.pathname === "/feed"
      ? document.querySelector<HTMLButtonElement>(
          "#conduit-feed-frame .js-ajax-pagination button.ajax-pagination-btn",
        )
      : null;
  if (button === currentButton) return;

  cleanupFeedPagination();
  currentButton = button;
  if (!button) return;

  observer = new IntersectionObserver(
    ([entry], paginationObserver) => {
      if (
        !entry.isIntersecting ||
        !button.isConnected ||
        observer !== paginationObserver ||
        location.pathname !== "/feed"
      ) {
        return;
      }
      paginationObserver.disconnect();
      button.click();
    },
    { rootMargin: "0px 0px 200px" },
  );
  observer.observe(button);
}
