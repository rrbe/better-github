import { chromium, expect, test as base } from "@playwright/test";
import { resolve } from "node:path";

export const test = base.extend({
  context: async ({}, use) => {
    const extension = resolve("dist");
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
});

export { expect };

// Exercise content script -> extension messaging -> service worker. Only the
// upstream API data is fixed, so these DOM tests need no GitHub credentials.
export async function stubCommitStats(context) {
  await context.route("https://api.github.com/**", async (route) => {
    if (route.request().url() !== "https://api.github.com/graphql") {
      await route.fulfill({ json: [] });
      return;
    }
    const { query } = route.request().postDataJSON();
    const repository = Object.fromEntries(
      [...query.matchAll(/(c_[0-9a-f]{40}):/g)].map(([, alias]) => [
        alias,
        { additions: 12, deletions: 3, changedFilesIfAvailable: 2 },
      ]),
    );
    if (query.includes("refs/tags/")) {
      repository.refs = { nodes: [{ name: "v2", target: { oid: "b".repeat(40) } }] };
    }
    await route.fulfill({ json: { data: { repository } } });
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() =>
    chrome.storage.local.set({
      githubToken: "fixture",
    }),
  );
}
