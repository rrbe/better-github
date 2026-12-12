# Better GitHub

[English](README.md) | [中文](README_CN.md)

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/annimelofpkbcphbdikipjlconehbnpb)](https://chromewebstore.google.com/detail/better-github/annimelofpkbcphbdikipjlconehbnpb)

Better GitHub 是一个增强 GitHub 使用体验的 Chrome 插件，灵感源自 [Refined GitHub](https://github.com/refined-github/refined-github)，但只专注于最常用到的体验优化，不会对 github 做太多侵入式修改，保持简单，有助于长期维护。

**开源且零追踪**——无数据分析，无遥测，所有数据均保留在您的浏览器中。（部分功能需要具有 `repo` 权限的 GitHub Token）

### 功能概览

- **Contributor Profile 增强** -- 帮你快速识别一个贡献者是不是“只会乱提交代码的纯 AI Coding 用户”
- **更好的 PR（拉取请求）与 Issue（问题）列表** —— 支持按最近更新排序，分支名称、冲突警告、评审状态及代码差异统计（diff stats）一目了然。
- **仓库额外扩展** —— 展示 Release 资源下载量，提供专门的 Releases 标签页、对关注者/分叉/点赞数（watchers/forks/stars）悬停预览，以及提交标签（commit tags）和代码差异统计。

> **注意：** 由于 GitHub 经常灰度测试功能，有些甚至不会出现在 Feature Preview 开关中，为了保持可维护性，本项目不会集成过多功能，如果碰到使用上的问题，请提交一个 issue 反馈。

|                                                      未使用 Better GitHub                                                      |                                                     使用 Better GitHub                                                      |
| :----------------------------------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/main_screenshot_without_better_github.png" alt="未使用 Better GitHub 的 GitHub 页面" width="600" /> | <img src="docs/screenshots/main_screenshot_with_better_github.png" alt="使用 Better GitHub 后的 GitHub 页面" width="600" /> |

## 功能详情

### 首页

- **Feed 自动加载** — 默认开启。在 `/feed` 页面滚动到接近底部时会自动加载更多动态。想手动加载时，可在**选项 → 首页**中关闭。

- ~~**Better Top Repositories** — 自动展开侧边栏 "Top repositories" 列表，并支持将常用仓库置顶。适用于 Dashboard、Feed 页面和导航抽屉。~~ 在 GitHub 新版首页，点击侧边栏的 **Edit repositories** 即可选择要置顶的仓库。[GitHub 更新公告](https://github.blog/changelog/2026-11-20-pin-your-favorite-repositories-to-your-dashboard/)

   <details>
      <summary>原扩展功能截图</summary>
      <img src="docs/screenshots/better-top-repositories.png" alt="Better Top Repositories" width="300" />
   </details>

### PR 和 Issue

- **默认按更新时间排序** — PR 和 Issue 列表默认按最近更新排序，而非 GitHub 默认的创建时间。不再错过活跃的 PR。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-issue-default-sort.png" alt="默认按更新时间排序" width="600" />
   </details>

- **PR 分支名显示** — 显示源分支，合入非默认分支时同时显示目标分支。点击分支名即可复制。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-branch-name.png" alt="PR 分支名与 Review 状态" width="600" />
   </details>

- **PR 冲突标识** — 在存在合并冲突的 PR 列表项上显示警告。只读取状态，不会创建或修改仓库 Label。需要 token。

- **PR Review 状态** — 在 PR 列表展示 review thread 的解决状态（已解决 / 未解决）。仅在 PR 存在 review thread 时显示，没有 review 评论的 PR 不会出现标记，draft PR 也不会。点击未解决数量，可查看每条讨论的首条评论和最新回复。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-review-status.png" alt="PR Review 状态" width="430" />
   </details>

- **PR Diff 统计** — 在 PR 列表的每一行展示新增行数、删除行数与变更文件数（例如 `+223 −114 · 5 files`）。需要 token。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-commit-diff-stats.png" alt="PR Diff 统计" width="430" />
   </details>

- **PR 变更文件预览** — 悬停 PR 差异统计可预览前 8 个文件，点击文件名直达对应的 diff。可以单独关闭预览，保留统计。

- **Issue 最新回复预览** — 悬停 Issue 的评论数可预览最新回复，点击预览直达对应评论。

- **PR Label 前置** — 将 PR 标签移到标题前方，提升可读性和浏览效率。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-label-position.png" alt="PR Label 前置" width="500" />
   </details>

### PR 详情页

- **PR 首次发布版本** — 在已合并 PR 的 **Merged** 旁显示首个包含合并提交的正式版本，点击版本号直达对应的 GitHub Release。

- **PR 快速 Approve** — 在 PR 详情页的 Reviewers 侧边栏添加"approve now"快捷按钮，快速通过 PR。需要 token。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-quick-approve.png" alt="PR 快速 Approve" width="300" />
   </details>

- **一键折叠/展开所有文件** — 在 diff 工具栏添加按钮，一键折叠或展开所有文件 diff；同时在文件树侧边栏添加按钮，一键折叠或展开所有目录。适用于 PR、commit 和 compare 页面，兼容新旧两种 "Files changed" 体验。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-collapse-expand-1.png" alt="一键折叠/展开所有文件" width="600" />
      <img src="docs/screenshots/pr-collapse-expand-2.png" alt="一键折叠/展开所有文件" width="300" />
   </details>

### 用户

- **贡献者背景卡** — 悬停用户名时，在 GitHub 原生 hovercard 底部追加账号年龄、粉丝与关注数量、与当前仓库的关系（首次贡献 / 回访贡献者）、历史 PR 和近一年活跃度。关注数达到 20,000 时显示疑似批量关注的提示，仅根据关注数量触发。活跃度一行需要 token。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/contributor-card.png" alt="贡献者背景卡" width="430" />
   </details>

### Actions

- **Actions 失败步骤** — 在失败的运行记录下显示首个失败步骤，点击直达对应日志。

### Commits

- **比较两个提交** — 悬停提交行，点击比较图标选定起点。再点击另一行的比较图标，即可打开 GitHub 对比页面。再次点击起点或按 Esc 取消。

- **Commit 标签显示** — 在 commits 列表页展示 git tag 标记，一眼看出哪些 commit 对应了 release 版本。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/commit-tags.png" alt="Commit 标签显示" width="300" />
   </details>

- **Commit Diff 统计** — 在 commits 列表页的每一行展示新增行数、删除行数与变更文件数（例如 `+223 −114 · 5 files`）。需要 token。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/pr-commit-diff-stats.png" alt="Commit Diff 统计" width="430" />
   </details>

### 仓库页面

- **Release 资源下载量** — 显示每个 Release 资源的下载次数，包括 GitHub 可能留空的零下载资源。GitHub 原生下载量仍在灰度中；如果页面同时出现两份下载量，可在扩展选项中关闭此功能。

- **Releases Tab** — 在仓库导航栏添加 Releases 标签页，快速访问。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/releases-tab.png" alt="Releases Tab" width="800" />
   </details>

- **Watch/Fork/Star 悬浮预览** — 在仓库页面悬停 Watch、Fork 或 Star 的数字，即可弹出预览列表，展示关注者、Fork 者或 Star 用户，并提供 "View all" 链接跳转完整页面。结果缓存 5 分钟，减少 API 请求。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/watch-fork-star-popup.png" alt="Watch/Fork/Star 悬浮预览" width="400" />
   </details>

- **最近提交 Commit Message 颜色** — 根据提交时间为最近的几个 commit message 添加颜色，帮助快速定位最新提交。常驻开启。

   <details>
      <summary>示例截图</summary>
      <img src="docs/screenshots/file-age-color.png" alt="最近修改文件颜色" width="600" />
   </details>

### 无法关闭的功能

有一些小功能，对页面体验没有太多实质影响，我不想设置太多开关，于是装上插件后他们总是保持开启

- 最近提交 Commit Message 颜色
- PR/Issue number copy
- Files changed 文件树和讨论预览中，同名文件会显示能区分它们的最短路径。
- 在文件中选中行号，点击行号旁的 **… → 复制路径和行号**，即可复制 `src/payment.ts:32-45` 这样的代码位置。

## 安装

### 通过 Chrome Web Store

[Chrome Web Store - Better Github](https://chromewebstore.google.com/detail/better-github/annimelofpkbcphbdikipjlconehbnpb)

### 自行打包安装

1. 克隆仓库并构建：

   ```sh
   pnpm install
   pnpm build
   ```

2. 打开 `chrome://extensions`，开启**开发者模式**，点击**加载已解压的扩展程序**，选择 `dist` 目录。

## 配置

右键扩展图标 → **选项**：

- **GitHub Token** — 用于访问私有仓库和获取 review 状态。需要 **classic** 类型的 token，勾选 `repo` 权限。[点此创建](https://github.com/settings/tokens)。
- **功能开关** — 可单独开启或关闭选项页列出的功能，修改后即时生效。
