import { test, expect, stubCommitStats } from "./extension.mjs";

const repo = "https://github.com/rrbe/better-github";
const commit = "7f2ad7a11a966bb330f0316ade5b6c8264ddaeee";

test.describe.configure({ timeout: 90_000 });

async function visit(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  expect(response?.status(), `GET ${url}`).toBe(200);
}

test("copies the number of a real issue", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "https://github.com",
  });
  await visit(
    page,
    "https://github.com/pnpm/pnpm/issues?q=is%3Aissue+is%3Aclosed+sort%3Aupdated-desc",
  );
  const title = page.locator('li h3 a[href*="/pnpm/pnpm/issues/"]').first();
  const number = new URL(await title.getAttribute("href"), page.url()).pathname.split("/").pop();
  await page
    .getByRole("button", { name: `Click to copy issue number: ${number}`, exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(number);
});

test("collapses and expands the actual files in a tag comparison", async ({ page }) => {
  await visit(page, `${repo}/compare/v1.20.1...v1.21.0`);
  const files = page.getByRole("button", { name: "Toggle diff contents", exact: true });
  // GitHub loads the comparison when the diff section comes into view.
  await page.locator("#diff").scrollIntoViewIfNeeded();
  await files.first().waitFor();
  const count = 13; // Files in v1.20.1...v1.21.0, including lazy-loaded diffs.
  await page.getByRole("button", { name: "Collapse all files", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Toggle diff contents", expanded: false }),
  ).toHaveCount(count);
  await page.getByRole("button", { name: "Expand all files", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Toggle diff contents", expanded: true }),
  ).toHaveCount(count);
});

test("retains the Releases link and fold button as the commit page hydrates", async ({ page }) => {
  const controls = ".better-github-releases-tab, .better-github-collapse-expand";
  await page.addInitScript((selector) => {
    window.removedControls = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (node instanceof Element && (node.matches(selector) || node.querySelector(selector))) {
            window.removedControls.push(node.tagName);
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  }, controls);
  await visit(page, `${repo}/commit/${commit}`);
  await expect(
    page
      .getByRole("navigation", { name: "Repository", exact: true })
      .getByRole("link", { name: /Releases/ }),
  ).toHaveAttribute("href", "/rrbe/better-github/releases");
  const fold = page.getByRole("button", { name: "Collapse all files", exact: true });
  await fold.click();
  await expect(page.getByRole("button", { name: "Expand all files", exact: true })).toBeVisible();
  await expect(
    page.locator(
      'react-app[data-ssr="true"]:not(.loaded), react-partial[partial-name="global-nav-bar"][data-ssr="true"]:not(.loaded)',
    ),
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.removedControls)).toEqual([]);
});

test("loads stats for new commits when Next Page replaces the rows", async ({ page, context }) => {
  await stubCommitStats(context);
  await visit(page, `${repo}/commits/main/`);
  const rows = page.locator('li[data-testid="commit-row-item"]');
  const first = rows.first();
  const commitLink = first.getByRole("heading").locator('a[href*="/commit/"]').first();
  const firstHref = await commitLink.getAttribute("href");
  await expect(first.locator(".better-github-commit-diff-stats")).toContainText("+12");
  await page.getByRole("link", { name: "Next Page" }).click();
  await expect(commitLink).not.toHaveAttribute("href", firstHref);
  await expect(first.locator(".better-github-commit-diff-stats")).toContainText("+12", {
    timeout: 1000,
  });
  await expect(rows.locator(".better-github-commit-diff-stats")).toHaveCount(await rows.count());
});
