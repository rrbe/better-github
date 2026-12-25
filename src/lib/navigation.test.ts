import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setUrl } from "../test-utils/url";
import { repoDashboard, dashboardRow } from "../test-utils/pr-dashboard";

type NavModule = typeof import("./navigation");

async function loadNavigation(): Promise<NavModule> {
  vi.resetModules();
  return import("./navigation");
}

describe("navigation", () => {
  let observers: MutationObserver[];
  beforeEach(() => {
    observers = [];
    const NativeObserver = MutationObserver;
    vi.stubGlobal(
      "MutationObserver",
      class extends NativeObserver {
        constructor(callback: MutationCallback) {
          super(callback);
          observers.push(this);
        }
      },
    );
    document.body.innerHTML = "";
    setUrl("https://github.com/owner/repo/pulls");
    vi.useFakeTimers();
    // navigation.ts attaches document/window listeners at module load with no
    // teardown, so resetModules()+reimport leaves prior listeners attached.
    // They fire stale handlers (caught + logged) on later dispatches — silence
    // the expected logging so it doesn't spam stderr with stacks.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    for (const observer of observers) observer.disconnect();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("runs all registered handlers synchronously on startNavigation()", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();
    const a = vi.fn();
    const b = vi.fn();

    onPageReady(a);
    onPageReady(b);
    startNavigation();

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("debounces rapid turbo:load + turbo:render into a single handler run", async () => {
    const { onPageReady } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);

    // Fire several SPA navigation events in quick succession.
    document.dispatchEvent(new Event("turbo:load"));
    document.dispatchEvent(new Event("turbo:render"));
    document.dispatchEvent(new Event("turbo:load"));

    // Nothing should have run yet — the debounce timer is still pending.
    expect(handler).not.toHaveBeenCalled();

    vi.runOnlyPendingTimers();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("runs handlers again on a later, separate navigation burst", async () => {
    const { onPageReady } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);

    document.dispatchEvent(new Event("turbo:load"));
    vi.runOnlyPendingTimers();
    expect(handler).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new Event("turbo:render"));
    vi.runOnlyPendingTimers();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("re-runs handlers via the polling interval after startNavigation()", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);

    startNavigation();
    expect(handler).toHaveBeenCalledTimes(1); // immediate run

    vi.advanceTimersByTime(2000);
    expect(handler).toHaveBeenCalledTimes(2); // one poll tick

    vi.advanceTimersByTime(2000);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("runs handlers on popstate (back/forward) after the timer flushes", async () => {
    const { onPageReady } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);

    window.dispatchEvent(new Event("popstate"));
    expect(handler).not.toHaveBeenCalled();

    vi.runOnlyPendingTimers();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each(["files", "changes"])("only reacts to path changes within PR /%s", async (tab) => {
    const navigation = new EventTarget();
    vi.stubGlobal("navigation", navigation);
    const { onPageReady } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);
    const path = `https://github.com/owner/repo/pull/42/${tab}`;
    const visit = (url: string) => {
      const from = { url: location.href };
      setUrl(url);
      navigation.dispatchEvent(Object.assign(new Event("currententrychange"), { from }));
      vi.runOnlyPendingTimers();
    };
    visit(path);
    expect(handler).toHaveBeenCalledTimes(1);
    visit(path + "?future=1#diff-a");
    visit(path + "?other=2");
    expect(handler).toHaveBeenCalledTimes(1);
    visit(path + "/abc?other=2");
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("handles late React rows in one frame without waiting for the poll or reacting to badges", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);
    startNavigation();

    document.body.innerHTML = repoDashboard(dashboardRow(7));
    document.querySelector("ul")!.insertAdjacentHTML("beforeend", dashboardRow(8));
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(2);

    document
      .querySelector("li")!
      .insertAdjacentHTML("beforeend", '<span class="better-github-branch-badge">feature</span>');
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(2);

    document.body.innerHTML = repoDashboard(dashboardRow(7));
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("handles late classic PR and issue rows but ignores detail pages", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);
    startNavigation();
    document.body.innerHTML = '<div id="issue_7"></div>';
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(2);

    setUrl("https://github.com/owner/repo/issues");
    document.body.innerHTML = '<div id="issue_8"></div>';
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(3);

    setUrl("https://github.com/owner/repo/issues/8");
    document.body.innerHTML = '<div id="issue_9"></div>';
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("handles late React issue rows in one frame", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();
    const handler = vi.fn();
    onPageReady(handler);
    setUrl("https://github.com/owner/repo/issues");
    startNavigation();

    document.body.innerHTML = `<react-app app-name="issues-react"><ul><li>
      <a data-testid="issue-pr-title-link" href="/owner/repo/issues/7">Issue</a>
    </li></ul></react-app>`;
    await vi.advanceTimersByTimeAsync(50);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  // Kept last: this registers a throwing handler whose module-level listeners
  // leak (see beforeEach), so running it after the others avoids re-firing the
  // throw inside their assertions.
  it("isolates a throwing handler so later handlers still run, and logs the error", async () => {
    const { onPageReady, startNavigation } = await loadNavigation();

    const boom = vi.fn(() => {
      throw new Error("handler blew up");
    });
    const after = vi.fn();

    onPageReady(boom);
    onPageReady(after);
    startNavigation();

    expect(boom).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[Better GitHub] Handler error:", expect.any(Error));
  });
});
