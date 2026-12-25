import { test, expect, stubCommitStats } from "./extension.mjs";

const repo = "/rrbe/better-github";
const nav =
  '<nav aria-label="Repository"><ul><li><a href="/rrbe/better-github/actions"><span>Actions</span></a></li></ul></nav>';
const releases = ".better-github-releases-tab a";
const fold = ".better-github-collapse-expand";
const badge = ".better-github-commit-diff-stats";
const promptly = { timeout: 900 }; // A two-second poll must not make a regression pass.

async function openFixture(page, path, html) {
  await page.context().setOffline(true);
  const url = `https://github.com${repo}/${path}`;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><body>${html}</body></html>`,
    }),
  );
  await page.goto(url);
}

async function hydrate(root, html) {
  await root.evaluate((element, markup) => {
    element.innerHTML = markup;
    element.classList.add("loaded");
  }, html);
}

async function setFeature(context, key, enabled) {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(([key, enabled]) => chrome.storage.local.set({ [key]: enabled }), [key, enabled]);
}

test("respects the saved Top repositories setting and pin order", async ({ page, context }) => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({
    "feature-better-top-repos": false,
    "pinned-repos": ["demo/three", "demo/two"],
  }));
  await page.route("https://github.com/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<div class="js-repos-container">
        <ul class="js-dashboard-repos-list">
          <li><a href="/demo/one">one</a></li>
          <li><a href="/demo/two">two</a></li>
        </ul>
        <form class="js-more-repos-form"><button type="submit">Show more</button></form>
      </div>
      <script>
        document.querySelector("form").onsubmit = (event) => {
          event.preventDefault();
          event.target.outerHTML = '<li><a href="/demo/three">three</a></li>';
        };
      </script>`,
    }),
  );
  await page.goto("https://github.com/");
  const options = await context.newPage();
  await options.goto(new URL("options.html", worker.url()).href);
  await options.locator("summary", { hasText: "Home" }).click();
  const toggle = options.locator("label:has(#feature-better-top-repos)");
  await expect(toggle.locator("input")).not.toBeChecked();
  const links = page.locator("li a");
  await expect(links).toHaveText(["one", "two"]);
  await expect(page.locator(".better-github-pin-btn")).toHaveCount(0);
  await toggle.click();
  await expect(links).toHaveText(["three", "two", "one"]);
  await toggle.click();
  await expect(links).toHaveText(["one", "two", "three"], promptly);
  await expect(page.locator(".better-github-pin-btn")).toHaveCount(0);
  await toggle.click();
  await expect(links).toHaveText(["three", "two", "one"], promptly);
  await page.getByRole("button", { name: "Unpin repository" }).first().click();
  await expect(links).toHaveText(["two", "one", "three"]);
  await page.reload();
  await expect(links).toHaveText(["two", "one", "three"]);
});

test("loads successive Feed pages and applies the auto-load toggle immediately", async ({
  page,
  context,
}) => {
  await page.route("https://github.com/feed", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<div id="conduit-feed-frame"><form class="js-ajax-pagination">
        <div style="height: 200vh"></div><button class="ajax-pagination-btn">More</button>
      </form></div>
      <script>
        document.querySelector("form").onsubmit = (event) => {
          event.preventDefault();
          const row = document.createElement("article");
          row.style.height = "200vh";
          event.submitter.replaceWith(row, event.submitter.cloneNode(true));
        };
      </script>`,
    }),
  );
  await page.goto("https://github.com/feed");
  const more = page.getByRole("button", { name: "More" });
  for (const count of [1, 2]) {
    await expect(page.locator("article")).toHaveCount(count - 1);
    await more.scrollIntoViewIfNeeded();
    await expect(page.locator("article")).toHaveCount(count);
  }

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const options = await context.newPage();
  await options.goto(new URL("options.html", worker.url()).href);
  await options.locator("summary", { hasText: "Home" }).click();
  const toggle = options.locator("label", { has: options.locator("#feature-feed-auto-load") });
  await toggle.click();
  await expect(toggle.locator("input")).not.toBeChecked();

  await more.scrollIntoViewIfNeeded();
  await more.click();
  await expect(page.locator("article")).toHaveCount(3);
  await more.scrollIntoViewIfNeeded();
  await expect(more).toBeInViewport();
  await toggle.click();
  await expect(page.locator("article")).toHaveCount(4);
});

test("copies a repository-qualified issue number after GitHub replaces the list", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "https://github.com",
  });
  const row = `<ul><li><h3><a data-testid="issue-listitem-title-link" href="${repo}/issues/7">Issue title</a></h3>
    <span>rrbe/better-github#7</span></li></ul>`;
  await openFixture(
    page,
    "issues?q=is%3Aissue+sort%3Aupdated-desc",
    `${nav}<react-app app-name="repo" data-ssr="true">${row}</react-app>`,
  );
  await expect(page.locator(releases)).toBeVisible();
  await hydrate(page.locator("react-app"), row);
  const copy = page.getByRole("button", { name: /copy issue number.*7/i });
  await expect(copy).toBeVisible(promptly);
  await copy.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("7");
  await expect(page.getByText("rrbe/better-github#7", { exact: true })).toBeVisible();
});

test("folds and expands the files of a tag comparison", async ({ page }) => {
  const file =
    '<div class="file-header"><button class="js-details-target" aria-expanded="true" onclick="this.setAttribute(\'aria-expanded\', this.getAttribute(\'aria-expanded\') !== \'true\')">Toggle diff contents</button></div>';
  await openFixture(
    page,
    "compare/v1...v2",
    `<div id="diff"><div id="toc"><div><form action="/users/diffview"><button>Split</button></form></div><div class="toc-diff-stats">Showing 2 changed files</div></div><div id="files">${file.repeat(2)}</div></div>`,
  );
  const files = page.getByRole("button", { name: "Toggle diff contents", expanded: false });
  await page.locator(fold).click({ timeout: 3000 });
  await expect(files).toHaveCount(2);
  await page.locator(fold).click();
  await expect(
    page.getByRole("button", { name: "Toggle diff contents", expanded: true }),
  ).toHaveCount(2);
});

test("keeps the Releases tab on the hydrated repository header", async ({ page }) => {
  await openFixture(
    page,
    "",
    `<react-partial partial-name="global-nav-bar" data-ssr="true">${nav}</react-partial>
    <div class="react-directory-commit-age"><relative-time datetime="2026-01-01"></relative-time></div>`,
  );
  await expect(page.locator("relative-time")).toHaveAttribute("data-better-github-heat", /\d/);
  await expect(page.locator(releases)).toHaveCount(0);
  await hydrate(page.locator("react-partial"), nav);
  await expect(page.locator(releases)).toHaveAttribute("href", `${repo}/releases`, promptly);
  await expect(page.locator(releases)).toBeVisible();
});

test("places the commit fold control on the hydrated toolbar", async ({ page }) => {
  const toolbar =
    '<div id="diff-content-parent"><div class="position-sticky"><div></div><div></div></div></div>';
  await openFixture(
    page,
    "commit/abc123",
    `${nav}<react-app app-name="repo" data-ssr="true">${toolbar}</react-app>`,
  );
  await expect(page.locator(releases)).toBeVisible();
  await expect(page.locator(fold)).toHaveCount(0);
  await hydrate(page.locator("react-app"), toolbar);
  await expect(page.locator(fold)).toBeVisible(promptly);
});

test("shows directory totals after switching from a PR conversation to Files changed", async ({
  page,
  context,
}) => {
  const conversation = `${repo}/pull/42`;
  const changes = `${conversation}/changes`;
  const range = `${changes}/abc123`;
  let requests = 0;
  await context.route(`https://github.com${changes}**`, (route) => {
    requests++;
    const isRange = new URL(route.request().url()).pathname === range;
    const key = isRange ? "pullRequestsChangesWithRangeRoute" : "pullRequestsChangesRoute";
    return route.fulfill({
      json: {
        payload: {
          [key]: {
            diffSummaries: [{ path: "src/lib/a.ts", linesAdded: isRange ? 3 : 9, linesDeleted: 1 }],
          },
        },
      },
    });
  });

  const tree = `<ul id="pr-file-tree"><li role="treeitem" aria-level="1" aria-expanded="false" id="src">
    <div><span class="TreeViewItemContentText">src</span></div></li></ul>`;
  await openFixture(
    page,
    "pull/42",
    `${nav}<main><react-app initial-path="${conversation}">
      <script type="application/json" data-target="react-app.embeddedData">{"payload":{"pullRequestsConversationsRoute":{}}}</script>
      <div id="pr-view">Conversation</div>
    </react-app></main>`,
  );
  await expect(page.locator(releases)).toBeVisible();
  const switchView = (view, html = tree) =>
    page.evaluate(
      ({ view, html }) => {
        history.pushState(null, "", view);
        document.querySelector("#pr-view").innerHTML = html;
      },
      { view, html },
    );

  const folderTotal = page.locator(".better-github-file-tree-diff-stats");
  await switchView(`${changes}?panel=mergeStatus&layout=split`);
  await expect(folderTotal).toHaveText("+9−1", promptly);
  await switchView(`${changes}?newOption=1#diff-a`);
  await expect(folderTotal).toHaveText("+9−1", promptly);
  await switchView(conversation, "Conversation");
  await expect(folderTotal).toHaveCount(0, promptly);
  await switchView(changes);
  await expect(folderTotal).toHaveText("+9−1", promptly);
  expect(requests).toBe(1);
  await switchView(range);
  await expect(folderTotal).toHaveText("+3−1", promptly);
  await page.evaluate((tree) => {
    document.querySelector("#pr-view").innerHTML = tree;
  }, tree);
  await expect(folderTotal).toHaveText("+3−1", promptly);
  await switchView(changes);
  await expect(folderTotal).toHaveText("+9−1", promptly);
  await folderTotal.evaluate((element) => element.remove());
  await expect(folderTotal).toHaveText("+9−1", promptly);
  expect(requests).toBe(2);
});

test("restores classic directory totals across documents until all file headers load", async ({
  page,
  context,
}) => {
  const tree = `<file-tree><ul><li aria-level="1" data-tree-entry-type="directory">
    <button class="ActionList-content">src</button>
    <ul><li data-tree-entry-type="file"><a href="#diff-a">a.ts</a></li>
    <li data-tree-entry-type="file"><a href="#diff-b">b.ts</a></li></ul>
  </li></ul></file-tree>`;
  const header = (id, n) => `<div class="js-file-header" data-anchor="diff-${id}">
    <div class="file-info"><span class="sr-only">${n} additions &amp; 1 deletion</span></div></div>`;
  const total = page.locator("file-tree .better-github-file-tree-diff-stats");
  await openFixture(
    page,
    "pull/42/files",
    `<main>${tree}${header("a", 3)}${header("b", 5)}</main>`,
  );
  await expect(total).toHaveText("+8−2");
  await openFixture(page, "pull/42/commits", "<main>Commits</main>");
  await openFixture(page, "pull/42/files?layout=split", `<main>${tree}${header("a", 7)}</main>`);
  await expect(total).toHaveText("+8−2", promptly);
  await page
    .locator("main")
    .evaluate((main, html) => main.insertAdjacentHTML("beforeend", html), header("b", 6));
  await expect(total).toHaveText("+13−2", promptly);
  await setFeature(context, "feature-pr-file-tree-diff-stats", false);
  await expect(total).toHaveCount(0, promptly);
  await setFeature(context, "feature-pr-file-tree-diff-stats", true);
  await expect(total).toHaveText("+13−2", promptly);
});

test("shows diff stats after hydration and after in-page commit pagination", async ({
  page,
  context,
}) => {
  await stubCommitStats(context);
  const row = (sha) =>
    `<ul><li data-testid="commit-row-item"><h4><a href="${repo}/commit/${sha}">${sha[0]}</a></h4></li></ul>`;
  const first = row("a".repeat(40));
  await openFixture(
    page,
    "commits/main",
    `${nav}<react-app app-name="repo" data-ssr="true">${first}</react-app>`,
  );
  await expect(page.locator(releases)).toBeVisible();
  await expect(page.locator(`${badge}, .bg-skeleton-pill--commit-diff`)).toHaveCount(0);
  await hydrate(page.locator("react-app"), first);
  await expect(page.locator(badge)).toHaveText("+12−32 files", promptly);
  await page.evaluate(
    (html) => {
      history.pushState(null, "", "?after=page1");
      document.querySelector("ul:has([data-testid='commit-row-item'])").outerHTML = html;
    },
    row("b".repeat(40)),
  );
  const nextRow = page
    .locator("li")
    .filter({ has: page.getByRole("link", { name: "b", exact: true }) });
  await expect(nextRow.locator(badge)).toHaveText("+12−32 files", promptly);
  await expect(nextRow.getByRole("link", { name: "v2" })).toHaveAttribute(
    "href",
    `${repo}/releases/tag/v2`,
  );
});

test("loads PR commit stats as rows come into view and respects the commit stats toggle", async ({
  page,
  context,
}) => {
  await stubCommitStats(context);
  const queries = [];
  context.on("request", (request) => {
    if (request.url() === "https://api.github.com/graphql") {
      queries.push(request.postDataJSON().query);
    }
  });
  const row = (id) => {
    const href = `${repo}/pull/66/commits/${id.repeat(40)}`;
    return `<li data-testid="commit-row-item" data-commit-link="${href}">
      <h4><a href="${href}">${id}</a></h4>
      <div class="container__abc"><div class="inner__abc"><div>author</div></div></div>
      <a href="${href}">${id.repeat(7)}</a>
    </li>`;
  };
  const rows = `<ul>${row("a")}<li style="height:150vh"></li>${row("b")}</ul>`;
  await openFixture(
    page,
    "pull/66/commits",
    `<react-app app-name="repo" data-ssr="true">${rows}</react-app>`,
  );
  await expect(page.locator(badge)).toHaveCount(0);
  await hydrate(page.locator("react-app"), rows);
  const stats = page.locator(`.inner__abc > ${badge}`);
  await expect(stats).toHaveText(["+12−32 files"], promptly);
  expect(queries.join(" ")).toContain("a".repeat(40));
  expect(queries.join(" ")).not.toContain("b".repeat(40));
  await page.getByRole("link", { name: "b", exact: true }).scrollIntoViewIfNeeded();
  await expect(stats).toHaveCount(2, promptly);
  expect(queries.join(" ")).not.toContain("refs/tags/");
  await expect(page.locator(".better-github-commit-tag")).toHaveCount(0);
  await setFeature(context, "feature-commit-diff-stats", false);
  await expect(stats).toHaveCount(0, promptly);
  await setFeature(context, "feature-commit-diff-stats", true);
  await expect(stats).toHaveCount(1, promptly);
});

async function openPRList(page, context, headRefName = "fix/config") {
  let fileRequests = 0;
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({ githubToken: "fixture" }));
  const url = `https://github.com${repo}/pull/65#discussion_r1`;
  const thread = {
    isResolved: false,
    path: "src/config.ts",
    line: 42,
    comments: { totalCount: 3, nodes: [{ author: { login: "sam" }, bodyText: "Check this", url }] },
    latestReply: { nodes: [{ author: { login: "lee" }, bodyText: "Updated" }] },
  };
  await context.route("https://api.github.com/graphql", (route) => {
    const preview = route.request().postDataJSON().query.includes("files(first: 8)");
    if (preview) fileRequests++;
    return route.fulfill({
      json: {
        data: {
          repository: {
            pr_65: {
              reviewThreads: { totalCount: 1, nodes: [thread] },
              headRefName,
              baseRefName: "testing",
              baseRepository: { defaultBranchRef: { name: "main" } },
              additions: 501,
              deletions: 717,
              changedFiles: 2,
              files: preview && {
                nodes: [
                  { path: "package.json", linesAdded: 8, linesDeleted: 12 },
                  { path: "pnpm-lock.yaml", linesAdded: 493, linesDeleted: 705 },
                ],
              },
            },
          },
        },
      },
    });
  });
  await openFixture(
    page,
    "pulls?q=is%3Apr+sort%3Aupdated-desc",
    `<react-app app-name="repo"><ul style="overflow:hidden">
       <li style="content-visibility:auto; padding-bottom:10px">
         <h3><a data-testid="listitem-title-link" href="${repo}/pull/65">Update config</a></h3>
         <div class="container__VGL_Vt"><div class="inner__Rm1Enx"></div></div>
       </li></ul></react-app>`,
  );
  return () => fileRequests;
}

test("keeps unresolved discussions clickable outside GitHub's clipped PR rows", async ({
  page,
  context,
}) => {
  await openPRList(page, context);
  const url = `https://github.com${repo}/pull/65#discussion_r1`;
  await page.getByRole("button", { name: "1 unresolved" }).click();
  const discussion = page.getByRole("link", { name: /Check this/ });
  await expect(discussion).toHaveAttribute("href", url);
  await discussion.click({ trial: true, timeout: 1500 });
  await expect(discussion).toContainText("↳ @lee: Updated");
  await page.keyboard.press("Escape");
  await expect(discussion).toBeHidden();
});

test("previews files on hover and preserves the link to all changes", async ({ page, context }) => {
  const fileRequests = await openPRList(page, context);
  const changes = `${repo}/pull/65/changes`;
  const stats = page.getByRole("link", { name: /501 additions/ });
  await expect(stats).toHaveAttribute("href", changes);
  expect(fileRequests()).toBe(0);
  await stats.hover();
  const file = page.getByRole("link", { name: /package.json/ });
  await expect(file).toHaveAttribute(
    "href",
    `https://github.com${changes}#diff-7ae45ad102eab3b6d7e7896acd08c427a9b25b346470d7bc6507b6481575d519`,
  );
  // A page refresh pass cleans up file-tree totals outside Files changed.
  await page.evaluate(() => document.dispatchEvent(new Event("turbo:render")));
  await file.hover();
  await expect(file).toContainText("+8−12", promptly);
  await page.mouse.move(0, 0);
  await expect(file).toBeHidden();
  expect(fileRequests()).toBe(1);
  await setFeature(context, "feature-pr-diff-stats", false);
  await expect(stats).toHaveCount(0, promptly);
  await expect(file).toHaveCount(0);
  await setFeature(context, "feature-pr-diff-stats", true);
  await stats.hover();
  await expect(file).toBeVisible(promptly);
  expect(fileRequests()).toBe(1);
});

test("links to the failed step only when a failed run scrolls into view", async ({ page, context }) => {
  const requests = [];
  await context.route("https://api.github.com/**/jobs?*", (route) => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      json: {
        jobs: [
          { conclusion: "success" },
          {
            id: 141, name: "test", conclusion: "failure",
            steps: [{ number: 10, name: "Test the current GitHub UI", conclusion: "failure" }],
          },
        ],
      },
    });
  });
  const row = (id, icon) => `<li><div data-listview-item-title-container><h4><a href="${repo}/actions/runs/${id}">CI ${id}</a></h4></div>
    <svg class="octicon-${icon}"></svg><div class="container__VGL_Vt"><div class="inner__Rm1Enx"></div></div></li>`;
  await openFixture(page, "actions", `${nav}<ul>${row(184, "check-circle-fill")}
    <li style="height:150vh"></li>${row(185, "x-circle-fill")}</ul>`);
  await expect(page.locator(releases)).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByText("CI 185").scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "test → Test the current GitHub UI" })).toHaveAttribute(
    "href", `${repo}/actions/runs/185/job/141#step:10:1`,
  );
  expect(requests).toEqual([`/repos${repo}/actions/runs/185/jobs`]);
  const step = page.getByRole("link", { name: "test → Test the current GitHub UI" });
  await setFeature(context, "feature-action-failure", false);
  await expect(step).toHaveCount(0, promptly);
  await setFeature(context, "feature-action-failure", true);
  await expect(step).toBeVisible(promptly);
  expect(requests).toHaveLength(1);
});

test("copying either branch keeps the diff stats in place", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "https://github.com",
  });
  const head = "feat/payment/long-branch-name-for-tracking-individual-refund-status";
  await openPRList(page, context, head);
  const base = page.getByText("testing", { exact: true });
  await expect(page.getByText(head, { exact: true })).toBeVisible();
  await expect(base).toBeHidden();
  await setFeature(context, "feature-pr-base-branch-names", true);
  await expect(base).toBeVisible(promptly);
  const stats = page.getByRole("link", { name: /501 additions/ });
  await expect(stats).toBeVisible();
  const before = await stats.boundingBox();
  const prefix = page.getByText(head, { exact: true }).locator("span").first();
  expect(await prefix.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  for (const name of ["testing", head]) {
    const branch = page.getByText(name, { exact: true });
    await branch.click();
    await expect(branch).toHaveClass(/branch-copied/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(name);
    expect(await stats.boundingBox()).toEqual(before);
  }
  await setFeature(context, "feature-pr-base-branch-names", false);
  await expect(base).toBeHidden(promptly);
  await expect(page.getByText(head, { exact: true })).toBeVisible();
});

test("copies a file location from the line menu on a branch with a slash", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "https://github.com",
  });
  await openFixture(
    page,
    "blob/feat/cart/src/cart%20item.ts",
    `<a data-testid="breadcrumbs-repo-link" href="${repo}/tree/feat/cart">better-github</a>
     <button data-testid="highlighted-line-menu-button" aria-expanded="false">Line actions</button>
     <template><ul role="menu" data-testid="highlighted-line-menu">
      <li role="menuitem">Copy lines</li>
      <li role="menuitem"><span data-component="ActionList.Item.Label">Copy permalink</span></li>
     </ul></template>
     <script>
      document.querySelector("button").onclick = function () {
        const menu = document.querySelector("ul");
        if (menu) menu.remove();
        else document.body.append(document.querySelector("template").content.cloneNode(true));
        this.setAttribute("aria-expanded", String(!menu));
      }
     </script>`,
  );
  for (const [hash, lines] of [["#L12", "12"], ["#L32-L45", "32-45"]]) {
    await page.evaluate((value) => { location.hash = value; }, hash);
    await page.getByRole("button", { name: "Line actions" }).click();
    await page.getByRole("menuitem", { name: "Copy path with line numbers" }).click();
    await expect(page.getByRole("menu")).toBeHidden();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`src/cart item.ts:${lines}`);
  }
});

test("links a merged PR to its first release and respects the setting without a reload", async ({
  page,
  context,
}) => {
  const sha = "a".repeat(40);
  const requests = [];
  await context.route("https://api.github.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === `/repos${repo}/releases`) {
      return route.fulfill({ json: [{ tag_name: "v1.22.0", published_at: "2026-11-29T12:00:00Z" }] });
    }
    if (path === `/repos${repo}/compare/${sha}...v1.22.0`) {
      return route.fulfill({ json: { status: "ahead" } });
    }
    return route.fulfill({ status: 404 });
  });
  const path = "pull/66";
  const pullRequest = { number: 66, mergeCommitSha: sha, mergedTime: "2026-11-29T08:00:00Z" };
  const data = { payload: { pullRequestsLayoutRoute: { pullRequest } } };
  await setFeature(context, "feature-pr-release", false);
  await openFixture(
    page,
    path,
    `<react-app app-name="repo" initial-path="${repo}/${path}">
       <script type="application/json" data-target="react-app.embeddedData">${JSON.stringify(data)}</script>
       <div style="height: 150vh"></div>
       <div data-component="PageHeader.Description" style="display:flex;gap:8px">
         <div><span data-status="pullMerged">Merged</span></div>
         <div style="display:flex;flex:1;flex-wrap:wrap;gap:4px;align-items:center;line-height:21px">
           <span>rrbe added 2 commits to main</span><relative-time>2 weeks ago</relative-time>
         </div>
       </div>
       <div data-component="PH_LeadingVisual"><span data-status="pullMerged">Merged</span></div>
     </react-app>`,
  );
  const badge = page.getByRole("link", { name: "First released in v1.22.0" });
  await expect(page.getByText("Merged")).toHaveCount(2);
  expect(requests).toEqual([]);
  await setFeature(context, "feature-pr-release", true);
  await expect(page.getByText("Merged").first()).not.toBeInViewport();
  expect(requests).toEqual([]);
  const time = page.locator("relative-time");
  const layout = () =>
    time.evaluate((el) => {
      const { left, right, top } = el.getBoundingClientRect();
      return { left, right, top: top + window.scrollY, rowHeight: el.parentElement.offsetHeight };
    });
  const before = await layout();
  await page.getByText("Merged").first().scrollIntoViewIfNeeded();
  await expect(badge).toHaveAttribute("href", `${repo}/releases/tag/v1.22.0`, promptly);
  expect(await layout()).toEqual(before);
  expect((await badge.boundingBox()).x).toBeGreaterThan(before.right);
  await setFeature(context, "feature-pr-release", false);
  await expect(badge).toHaveCount(0, promptly);
  await expect(page.getByText("Merged")).toHaveCount(2);
  await setFeature(context, "feature-pr-release", true);
  await expect(badge).toBeVisible(promptly);
  expect(requests).toEqual([`/repos${repo}/releases`, `/repos${repo}/compare/${sha}...v1.22.0`]);
});
