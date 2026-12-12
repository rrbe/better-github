import { t } from "./i18n";

// GitHub's list rows use content-visibility: auto, which clips descendants even
// with a high z-index. A native popover stays in the row DOM but paints above it.
let dismiss: (() => void) | undefined;

export function createListPopover(host: HTMLElement, onClose: () => void) {
  const popup = document.createElement("div");
  popup.className = "better-github-list-popover";
  popup.popover = "manual";
  popup.addEventListener("click", (event) => event.stopPropagation());
  const body = document.createElement("div");
  popup.append(body);
  host.append(popup);

  function hide() {
    if (dismiss !== hide) return;
    dismiss = undefined;
    document.removeEventListener("click", hide);
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", hide);
    popup.hidePopover();
    onClose();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") hide();
  }

  let anchorTop: number;
  function onScroll(event: Event) {
    if (event.target !== body && host.getBoundingClientRect().top !== anchorTop) hide();
  }

  function show() {
    dismiss?.();
    dismiss = hide;
    const rect = host.getBoundingClientRect();
    anchorTop = rect.top;
    const above = rect.top > innerHeight - rect.bottom;
    const gap = 8;
    popup.showPopover();
    const left = Math.max(gap, Math.min(rect.left, innerWidth - popup.offsetWidth - gap));
    popup.style.left = `${left}px`;
    popup.style.setProperty("--bg-caret-left", `${rect.left - left + Math.min(rect.width / 2, 24) - 5}px`);
    popup.toggleAttribute("data-above", above);
    popup.style.top = above ? "auto" : `${rect.bottom + gap}px`;
    popup.style.bottom = above ? `${innerHeight - rect.top + gap}px` : "auto";
    body.style.maxHeight = `${Math.max(rect.top, innerHeight - rect.bottom) - 2 * gap}px`;
    document.addEventListener("click", hide);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", hide);
  }

  return { popup, body, show, hide };
}

export function attachHoverPreview(host: HTMLElement, load: () => Promise<Node[]>) {
  let open = false;
  let timer: ReturnType<typeof setTimeout>;
  const { popup, body, show, hide } = createListPopover(host, () => {
    open = false;
  });

  function schedulePreview() {
    clearTimeout(timer);
    if (open) return;
    timer = setTimeout(async () => {
      if (!host.isConnected) return;
      body.className = "better-github-preview-message";
      body.textContent = t("loading");
      show();
      open = true;
      const rows = await load().catch(() => []);
      if (rows.length) {
        body.className = "";
        body.replaceChildren(...rows);
      } else {
        body.textContent = t("failedToLoad");
      }
    }, 300);
  }

  function scheduleHide() {
    clearTimeout(timer);
    // Let the pointer cross the gap to the links inside the preview.
    timer = setTimeout(hide, 200);
  }

  host.addEventListener("mouseenter", schedulePreview);
  host.addEventListener("mouseleave", scheduleHide);
  // A hydrated issue row can replace the counter under a stationary pointer.
  if (host.matches(":hover")) schedulePreview();

  return () => {
    clearTimeout(timer);
    host.removeEventListener("mouseenter", schedulePreview);
    host.removeEventListener("mouseleave", scheduleHide);
    hide();
    popup.remove();
  };
}
