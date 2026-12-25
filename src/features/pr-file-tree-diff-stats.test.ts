import { afterEach, expect, it, vi } from "vitest";
import {
  fetchPRFileDiffSummaries,
  getClassicDirectoryTotals,
  saveClassicDirectoryTotals,
} from "../lib/github-api";
import { setUrl } from "../test-utils/url";
import { cleanupPRFileTreeDiffStats, injectPRFileTreeDiffStats } from "./pr-file-tree-diff-stats";

vi.mock("../lib/github-api");

const badge = ".better-github-file-tree-diff-stats";
const pr = "/owner/repo/pull/42";
const path = pr + "/changes";
const summaries = [{ path: "src/a.ts", linesAdded: 9, linesDeleted: 1 }];
const tree = `<ul id="pr-file-tree">
  <li role="treeitem" aria-level="1" aria-expanded="false" id="src">
    <div><span class="TreeViewItemContentText">src</span></div>
  </li></ul>`;

function showView(view: string, content?: string): void {
  setUrl("https://github.com" + view);
  if (content !== undefined) document.body.innerHTML = `<main>${content}</main>`;
  injectPRFileTreeDiffStats();
}

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  cleanupPRFileTreeDiffStats();
  document.body.replaceChildren();
});

function embedded(initialPath: string): string {
  const data = { payload: { pullRequestsChangesRoute: { diffSummaries: summaries } } };
  return `<react-app initial-path="${initialPath}">
    <script data-target="react-app.embeddedData" type="application/json">${JSON.stringify(data)}</script>
    ${tree}
  </react-app>`;
}

it("uses the embedded summary across query strings and fragments", () => {
  const fetch = vi.mocked(fetchPRFileDiffSummaries).mockResolvedValue(null);
  showView(path + "?panel=mergeStatus", embedded(path + "?layout=split"));
  const initial = document.querySelector(badge);
  expect(initial?.textContent).toBe("+9−1");
  for (const suffix of ["?panel=comments", "?future=abc&w=1#diff-file", ""]) {
    showView(path + suffix);
    expect(document.querySelector(badge)).toBe(initial);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("prefers a new embedded payload to an older request and revalidates it on a later visit", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const fetch = vi
    .mocked(fetchPRFileDiffSummaries)
    .mockResolvedValueOnce([{ path: "src/a.ts", linesAdded: 2, linesDeleted: 0 }])
    .mockResolvedValueOnce([{ path: "src/a.ts", linesAdded: 12, linesDeleted: 3 }]);
  showView(path, tree);
  showView(path, embedded(path));
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  showView(pr + "/checks", "Checks");
  showView(path + "?unknown=1", tree);
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");

  now.mockReturnValue(1000 + 5 * 60 * 1000 + 1);
  showView(path + "?unknown=2", tree);
  expect(fetch).toHaveBeenCalledTimes(1);
  showView(pr, "Overview");
  showView(path, tree);
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+12−3");
});

it("uses a pending request across PR tabs and remembers a response that arrives offscreen", async () => {
  const fetch = vi.mocked(fetchPRFileDiffSummaries).mockResolvedValue(summaries);
  showView(path + "?layout=split", tree);
  showView(pr + "/commits", "Commits");
  showView(path + "?other=value", tree);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(path);
  showView(pr, "Overview");
  await Promise.resolve();
  expect(document.querySelector(badge)).toBeNull();
  showView(path, tree);
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
});

it("restores the last totals while a remounted tree loads fresh data for the same diff", async () => {
  vi.mocked(fetchPRFileDiffSummaries)
    .mockResolvedValueOnce(summaries)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce([{ path: "src/a.ts", linesAdded: 10, linesDeleted: 2 }]);
  showView(path, tree);
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");

  showView(pr, "Overview");
  showView(path, tree);
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  await Promise.resolve();
  injectPRFileTreeDiffStats();
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+10−2");
});

it.each([path + "/abc", "/owner/repo/pull/43/changes"])(
  "ignores restored totals and late responses from a different diff on %s",
  async (next) => {
    let finish!: () => void;
    vi.mocked(fetchPRFileDiffSummaries)
      .mockResolvedValueOnce(summaries)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () => resolve(summaries);
        }),
      )
      .mockResolvedValueOnce([{ path: "src/a.ts", linesAdded: 3, linesDeleted: 0 }]);
    showView(path, tree);
    await Promise.resolve();
    showView(pr, "Overview");
    showView(path, tree);
    expect(document.querySelector(badge)?.textContent).toBe("+9−1");

    showView(next);
    expect(document.querySelector(badge)).toBeNull();
    await Promise.resolve();
    finish();
    await Promise.resolve();
    expect(document.querySelector(badge)?.textContent).toBe("+3−0");
  },
);

it("accepts a pending summary across query changes and remembers each commit range", async () => {
  const fetch = vi
    .mocked(fetchPRFileDiffSummaries)
    .mockResolvedValueOnce(summaries)
    .mockResolvedValueOnce([{ path: "src/a.ts", linesAdded: 3, linesDeleted: 0 }])
    .mockResolvedValue(null);
  showView(path + "?panel=mergeStatus", tree);
  setUrl("https://github.com" + path + "?other=1#diff-source");
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  showView(path + "?w=1&future=2");
  expect(fetch).toHaveBeenCalledExactlyOnceWith(path);

  showView(path + "/abc?any=1");
  expect(document.querySelector(badge)).toBeNull();
  await Promise.resolve();
  expect(fetch).toHaveBeenLastCalledWith(path + "/abc");
  expect(document.querySelector(badge)?.textContent).toBe("+3−0");

  showView(path);
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
  showView(path + "/abc");
  expect(document.querySelector(badge)?.textContent).toBe("+3−0");
});

it("retries a failed summary once per view without duplicating pending requests", async () => {
  const fetch = vi.mocked(fetchPRFileDiffSummaries).mockResolvedValue(null);
  showView(path, tree);
  injectPRFileTreeDiffStats();
  expect(fetch).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  injectPRFileTreeDiffStats();
  await Promise.resolve();
  injectPRFileTreeDiffStats();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(document.querySelector(badge)).toBeNull();

  showView(path + "/abc");
  await Promise.resolve();
  fetch.mockResolvedValueOnce(summaries);
  injectPRFileTreeDiffStats();
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+9−1");
});

it.each([
  [path, "pullRequestsChangesRoute"],
  [path + "/abc", "pullRequestsChangesWithRangeRoute"],
])("totals nested files independently of the rendered diff on %s", (view, route) => {
  setUrl("https://github.com" + view);
  const data = {
    payload: {
      [route]: {
        diffSummaries: [
          { path: "src/lib/generated/client/deep/a.ts", linesAdded: 4, linesDeleted: 1 },
          { path: "src/b.ts", linesAdded: 6, linesDeleted: 2 },
          { path: "src2/b.ts", linesAdded: 80, linesDeleted: 20 },
        ],
      },
    },
  };
  const label = '<div><span class="TreeViewItemContentText"><span>name</span></span></div>';
  document.body.innerHTML = `<main><react-app initial-path="${view}">
    <script data-target="react-app.embeddedData" type="application/json">${JSON.stringify(data)}</script>
    <ul id="pr-file-tree"><li role="treeitem" aria-level="1" aria-expanded="false" id="src">${label}</li></ul>
    </react-app></main>`;
  injectPRFileTreeDiffStats();
  const folder = document.getElementById("src")!;
  expect(folder.querySelector(badge)?.textContent).toBe("+10−3");
  folder.setAttribute("aria-expanded", "true");
  folder.insertAdjacentHTML(
    "beforeend",
    `<ul><li role="treeitem" aria-level="2" id="src/lib" aria-expanded="true">${label}
      <ul><li role="treeitem" aria-level="3" id="src/lib/generated/client" aria-expanded="true">${label}
        <ul><li role="treeitem" aria-level="4" id="src/lib/generated/client/deep" aria-expanded="true">${label}
          <ul><li role="treeitem" aria-level="5" id="src/lib/generated/client/deep/a.ts">${label}</li></ul>
        </li></ul>
      </li></ul>
    </li></ul>`,
  );
  injectPRFileTreeDiffStats();
  expect([...folder.querySelectorAll(badge)].map((el) => el.textContent)).toEqual([
    "+10−3",
    "+4−1",
    "+4−1",
  ]);
  expect(document.getElementById("src/lib/generated/client/deep")!.querySelector(badge)).toBeNull();
  expect(
    document.getElementById("src/lib/generated/client/deep/a.ts")!.querySelector(badge),
  ).toBeNull();
});

const header = (id: string) => `<div class="js-file-header" data-anchor="diff-${id}">
    <div class="file-info"><span class="sr-only">2 additions &amp; 1 deletion</span></div></div>`;

it("saves complete classic folders while another folder is still loading", async () => {
  const folder = (id: string) => `<li aria-level="1" data-tree-entry-type="directory">
    <button class="ActionList-content">${id}</button>
    <ul><li data-tree-entry-type="file"><a href="#diff-${id}">${id}.ts</a></li></ul></li>`;
  const classic = `<file-tree><ul>${folder("a")}${folder("b")}</ul></file-tree>`;
  const files = pr + "/files";
  vi.mocked(getClassicDirectoryTotals).mockResolvedValueOnce([]);
  showView(files, classic + header("a"));
  await Promise.resolve();
  expect(saveClassicDirectoryTotals).toHaveBeenCalledExactlyOnceWith(files, [["#diff-a", 2, 1]]);

  cleanupPRFileTreeDiffStats();
  vi.mocked(getClassicDirectoryTotals).mockResolvedValueOnce([["#diff-a", 2, 1]]);
  showView(files + "?unknown=2", classic);
  await Promise.resolve();
  expect(document.querySelector(badge)?.textContent).toBe("+2−1");
  expect(document.querySelectorAll(badge)).toHaveLength(1);
  showView(files, classic.replace("#diff-a", "#diff-c"));
  expect(document.querySelector(badge)).toBeNull();
  expect(saveClassicDirectoryTotals).toHaveBeenCalledTimes(1);
});

it("shows a classic folder total only when all its file headers are available", async () => {
  vi.mocked(getClassicDirectoryTotals).mockResolvedValue([["#diff-a #diff-b", 1, 0]]);
  const classic = `<file-tree><ul><li aria-level="3" data-tree-entry-type="directory">
    <button class="ActionList-content" aria-expanded="false">src/lib</button>
    <ul><li aria-level="4" data-tree-entry-type="directory"><button class="ActionList-content">deep</button>
    <ul>${["a", "b"].map((id) => `<li data-tree-entry-type="file"><a href="#diff-${id}">${id}</a></li>`).join("")}</ul>
    </li></ul></li></ul></file-tree>`;
  showView(pr + "/files", classic + header("a"));
  expect(document.querySelector(badge)).toBeNull();
  document.querySelector("main")!.insertAdjacentHTML("beforeend", header("b"));
  injectPRFileTreeDiffStats();
  await Promise.resolve();
  expect(document.querySelector(`button > ${badge}`)?.textContent).toBe("+4−2");
  expect(document.querySelectorAll(badge)).toHaveLength(1);
  expect(document.querySelector(`a ${badge}`)).toBeNull();
  expect(saveClassicDirectoryTotals).toHaveBeenCalledExactlyOnceWith(pr + "/files", [
    ["#diff-a #diff-b", 4, 2],
  ]);

  showView(pr, "Conversation");
  showView(pr + "/files?layout=split", classic);
  expect(document.querySelector(badge)?.textContent).toBe("+4−2");
  document
    .querySelector("main")!
    .insertAdjacentHTML(
      "beforeend",
      header("a").replace("2 additions", "5 additions") + header("b"),
    );
  injectPRFileTreeDiffStats();
  expect(document.querySelector(badge)?.textContent).toBe("+7−2");

  showView(pr + "/files/abc", classic);
  expect(document.querySelector(badge)).toBeNull();
  expect(fetchPRFileDiffSummaries).not.toHaveBeenCalled();
});
