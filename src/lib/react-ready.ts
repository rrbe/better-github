import { PR_DASHBOARD_SELECTOR } from "./pr-list-dom";

const READY_TIMEOUT = 5000;
const SSR_ROOT = `:is(${PR_DASHBOARD_SELECTOR}, react-app[app-name="issues-react"], react-partial[partial-name="global-nav-bar"])[data-ssr="true"]`;
const watching = new WeakSet<Element>();
const timedOut = new WeakSet<Element>();

export function isReactReady(element: Element): boolean {
  const root = element.closest(SSR_ROOT);
  return !root || root.classList.contains("loaded") || timedOut.has(root);
}

export function watchReactReady(onReady: () => void): void {
  for (const app of document.querySelectorAll(SSR_ROOT)) {
    if (isReactReady(app) || watching.has(app)) continue;
    watching.add(app);
    const finish = () => {
      observer.disconnect();
      clearTimeout(timer);
      if (app.isConnected) onReady();
    };
    const observer = new MutationObserver(() => {
      if (app.classList.contains("loaded")) finish();
    });
    const timer = setTimeout(() => {
      timedOut.add(app);
      finish();
    }, READY_TIMEOUT);
    observer.observe(app, { attributes: true, attributeFilter: ["class"] });
  }
}
