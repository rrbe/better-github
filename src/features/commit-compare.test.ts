import { afterEach, expect, it } from "vitest";
import { setUrl } from "../test-utils/url";
import { cleanupCommitCompare, injectCommitCompare } from "./commit-compare";

function showCommit(repo: string, ref: string, sha: string) {
  setUrl(`https://github.com/owner/${repo}/commits/${ref}`);
  document.body.innerHTML = `
    <li data-testid="commit-row-item">
      <h4><a href="/owner/${repo}/commit/${sha}">Commit</a></h4>
      <div><a data-testid="commit-row-browse-repo" href="/owner/${repo}/tree/${sha}">Browse</a></div>
    </li>`;
  injectCommitCompare();
  return document.querySelector<HTMLButtonElement>(".better-github-commit-compare")!;
}

afterEach(() => {
  cleanupCommitCompare();
  document.body.innerHTML = "";
});

it("retains the selected commit when GitHub replaces rows and resets it on Escape", () => {
  const sha = "a".repeat(40);
  showCommit("repo", "main", sha).click();
  const replacement = showCommit("repo", "main", sha);
  injectCommitCompare();
  expect(document.querySelectorAll(".better-github-commit-compare")).toHaveLength(1);
  expect(replacement.getAttribute("aria-pressed")).toBe("true");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(replacement.getAttribute("aria-pressed")).toBe("false");
});

it.each([
  ["repo", "dev"],
  ["other", "main"],
])("starts a new selection when switching to %s/commits/%s", (repo, ref) => {
  showCommit("repo", "main", "a".repeat(40)).click();
  const next = showCommit(repo, ref, "b".repeat(40));
  expect(next.title).toBe("Select bbbbbbb as the base for comparison");
  next.click();
  expect(next.getAttribute("aria-pressed")).toBe("true");
});
