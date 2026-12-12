# Better GitHub

[English](README.md) | [中文](README_CN.md)

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/annimelofpkbcphbdikipjlconehbnpb)](https://chromewebstore.google.com/detail/better-github/annimelofpkbcphbdikipjlconehbnpb)

Better GitHub is a Chrome extension that enhances the GitHub experience. Inspired by [Refined GitHub](https://github.com/refined-github/refined-github), it focuses on the improvements people use most without making too many intrusive changes to GitHub. Keeping it simple makes it easier to maintain in the long run.

**Open source and zero-tracking** — no analytics, no telemetry; all your data stays in your browser. (Some features require a GitHub token with the `repo` scope.)

### Features Overview

- **Contributor profile insights** — quickly tell whether a contributor is just an "AI-coding account that spams low-quality commits."
- **Better PR and issue lists** — sort by most recently updated, with branch names, conflict warnings, review status, and diff stats all at a glance.
- **Repository extras** — release asset download counts, a dedicated Releases tab, hover previews for watcher/fork/star counts, plus commit tags and diff stats.

> **Note:** GitHub frequently A/B tests features, some of which do not even appear under Feature Preview. To keep the project maintainable, we will limit the number of features we add. If you run into a problem, please file an issue.

| Without Better GitHub | With Better GitHub |
| :---: | :---: |
| <img src="docs/screenshots/main_screenshot_without_better_github.png" alt="GitHub without Better GitHub" width="600" /> | <img src="docs/screenshots/main_screenshot_with_better_github.png" alt="GitHub with Better GitHub" width="600" /> |

## Feature Details

### Home

- **Feed Auto-Load** — On by default. Scroll near the bottom of `/feed` to load more posts. Turn it off under **Options → Home** to load more posts manually.

- ~~**Better Top Repositories** — Auto-expand the "Top repositories" sidebar list and pin your favorite repos to the top. Works on the dashboard, feed page, and navigation drawer.~~ On GitHub’s new dashboard, use **Edit repositories** in the sidebar to choose your favorites. [GitHub changelog](https://github.blog/changelog/2026-11-20-pin-your-favorite-repositories-to-your-dashboard/)

   <details>
      <summary>Former extension UI</summary>
      <img src="docs/screenshots/better-top-repositories.png" alt="Better Top Repositories" width="300" />
   </details>

### PRs and issues

- **Default Sort by Updated** — Sort PR and issue lists by recently updated instead of GitHub's default creation time order. No more missing active PRs.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-issue-default-sort.png" alt="Default Sort by Updated" width="600" />
   </details>

- **PR Branch Names** — Show the source branch and any non-default target. Click a branch to copy its name.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-branch-name.png" alt="PR Branch Names" width="600" />
   </details>

- **PR Conflict Indicator** — Show a warning on PR list items that have merge conflicts. This is a read-only status and does not create or modify repository labels. Requires a token.

- **PR Review Status** — Show review thread resolution status (resolved / unresolved) on the PR list. Only appears on PRs that have review threads; PRs without any review comments won't show a badge. Draft PRs are also excluded. Click an unresolved count to see the opening comment and latest reply in each thread.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-review-status.png" alt="PR Review Status" width="430" />
   </details>

- **PR Diff Stats** — Show additions, deletions, and changed file count (e.g. `+223 −114 · 5 files`) on each row of the PR list. Requires a token.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-commit-diff-stats.png" alt="PR Diff Stats" width="430" />
   </details>

- **PR File Preview** — Hover over PR diff stats to preview up to eight files and click a file to jump to its diff. The preview can be turned off while keeping the stats.

- **Latest Issue Reply** — Hover over an issue’s comment count to preview the latest reply and open its permalink.

- **PR Label Position** — Move labels to the front of PR titles for better visibility and scanning.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-label-position.png" alt="PR Label Position" width="500" />
   </details>

### PR details

- **First PR Release** — On merged PRs, click the version next to **Merged** to open the first stable GitHub Release whose history includes the merge commit.

- **PR Approve Now** — Add an "approve now" shortcut to the Reviewers sidebar on PR detail pages for quick approval. Requires a token.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-quick-approve.png" alt="PR Approve Now" width="300" />
   </details>

- **Collapse/Expand All Files** — Add buttons to the diff toolbar to collapse or expand all file diffs in one click, plus a button inside the file tree to collapse or expand all folders. Works on PR, commit, and compare pages, and compatible with both the old and the new "Files changed" experience.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-collapse-expand-1.png" alt="Collapse/Expand All Files" width="600" />
      <img src="docs/screenshots/pr-collapse-expand-2.png" alt="Collapse/Expand All Files" width="300" />
   </details>

### Profile

- **Contributor Card** — Hover a username to append account age, follower/following counts, relation to the current repo (first-time vs. returning contributor), PR history, and last-year activity to GitHub's native hovercard. Following 20,000 or more users shows a possible mass-following hint based only on that count. The activity row requires a token.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/contributor-card.png" alt="Contributor Card" width="430" />
   </details>

### Actions

- **Actions failures** — Failed runs show a link to the first failed step in the job log.

### Commits

- **Compare Commits** — Hover over a commit and click the compare icon to set the base. Click the icon on another commit to open GitHub’s comparison. Click the base again or press Esc to cancel.

- **Commit Tags** — Show git tags as badges on the commits list page, so you can instantly see which commits are tagged releases.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/commit-tags.png" alt="Commit Tags" width="300" />
   </details>

- **Commit Diff Stats** — Show additions, deletions, and changed file count (e.g. `+223 −114 · 5 files`) on each row of the commits list page. Requires a token.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/pr-commit-diff-stats.png" alt="Commit Diff Stats" width="430" />
   </details>

### Repository

- **Release Asset Downloads** — Show the download count for every release asset, including zero-download assets that GitHub may leave blank. GitHub's native counts are still rolling out; disable this feature in the extension options if both counts appear.

- **Releases Tab** — Add a Releases tab to the repository navigation bar for quick access.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/releases-tab.png" alt="Releases Tab" width="800" />
   </details>

- **Watch/Fork/Star Popup** — Hover over the Watch, Fork, or Star counts on a repo page to preview the full list of watchers, forks, or stargazers in a popup, with "View all" links to the full pages. Results are cached for 5 minutes to minimize API calls.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/watch-fork-star-popup.png" alt="Watch/Fork/Star Popup" width="400" />
   </details>

- **Recent Commit Message Color** — Highlight recent commits with color based on their age, making it easy to spot the latest changes. Always on.

   <details>
      <summary>Screenshot</summary>
      <img src="docs/screenshots/file-age-color.png" alt="Recent Commit Message Color" width="600" />
   </details>

### Features that cannot be disabled

A few small features have little impact on the page experience. To avoid adding too many settings, they stay enabled after you install the extension:

- Recent Commit Message Color
- Copy PR/Issue numbers
- Files changed and review previews show the shortest distinguishing path for files with the same name.
- Select lines in a file and choose **Copy path with line numbers** in the line menu to copy a location like `src/payment.ts:32-45`.

## Installation

### Chrome Web Store

[Chrome Web Store - Better GitHub](https://chromewebstore.google.com/detail/better-github/annimelofpkbcphbdikipjlconehbnpb)

### Build from Source

1. Clone the repo and build:

   ```sh
   pnpm install
   pnpm build
   ```

2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `dist` folder.

## Configuration

Right-click the extension icon → **Options**:

- **GitHub Token** — A **classic** personal access token for private repos and review status. Needs `repo` scope. [Create one here](https://github.com/settings/tokens).
- **Feature Toggles** — Turn features listed on the options page on or off individually. Changes take effect immediately.
