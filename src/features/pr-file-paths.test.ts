import { expect, it } from "vitest";
import { shortestFilePaths } from "../lib/file-paths";
import { updatePRFilePaths } from "./pr-file-paths";

it("keeps unique names short and disambiguates paths even across repeated threads", () => {
  const names = shortestFilePaths([
    "app/pages/index.ts",
    "lib/pages/index.ts",
    "tests/index.ts",
    "index.ts",
    "src/config.ts",
    "src/config.ts",
  ]);
  expect([...names.values()]).toEqual([
    "app/pages/index.ts",
    "lib/pages/index.ts",
    "tests/index.ts",
    "index.ts",
    "config.ts",
  ]);
});

it("adds only the necessary directory to duplicate file labels in the React tree", () => {
  const tree = document.createElement("ul");
  tree.innerHTML = ["src/api/index.ts", "src/web/index.ts", "src/test.ts"]
    .map(
      (id) =>
        `<li role="treeitem" id="${id}"><span class="TreeViewItemContentText">${id.split("/").pop()}</span></li>`,
    )
    .join("");
  updatePRFilePaths(tree);
  expect([...tree.querySelectorAll("span")].map((label) => label.dataset.bgDirectory)).toEqual([
    "api/",
    "web/",
    undefined,
  ]);
});
