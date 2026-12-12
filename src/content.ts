import { onPageReady, startNavigation } from "./lib/navigation";
import { initLocale, setLocale, LOCALE_KEY, type LocalePref } from "./lib/i18n";
import { cleanupActionFailures, injectActionFailures } from "./features/action-failure";
import { injectPRBranchNames } from "./features/pr-branch-names";
import {
  cleanupIssueCommentPreviews,
  injectIssueCommentPreviews,
} from "./features/issue-comment-preview";
import { setupFileLocationCopy } from "./features/copy-file-location";
import { injectNumberCopy } from "./features/number-copy";
import {
  cleanupPRConflictIndicator,
  injectPRConflictIndicator,
} from "./features/pr-conflict-indicator";
import { injectPRReviewStatus } from "./features/pr-review-status";
import { cleanupPRRelease, injectPRRelease } from "./features/pr-release";
import { cleanupPRDiffStats, injectPRDiffStats, setPRFilePreviews } from "./features/pr-diff-stats";
import {
  injectPRFileTreeDiffStats,
  cleanupPRFileTreeDiffStats,
} from "./features/pr-file-tree-diff-stats";
import { injectReleasesTab } from "./features/release-tab";
import {
  cleanupReleaseAssetDownloads,
  injectReleaseAssetDownloads,
} from "./features/release-asset-downloads";
import { injectPRLabelPosition, cleanupPRLabelPosition } from "./features/pr-label-position";
import { injectFileAgeColor } from "./features/file-age-color";
import { injectPRApproveNow } from "./features/pr-approve-now";
import { applyDefaultSort } from "./features/default-sort";
import { injectCommitTags } from "./features/commit-tags";
import { injectCommitDiffStats } from "./features/commit-diff-stats";
import { cleanupCommitCompare, injectCommitCompare } from "./features/commit-compare";
import {
  cleanupWatchForkStarPopup,
  injectWatchForkStarPopup,
} from "./features/watch-fork-star-popup";
import { injectPRCollapseExpand } from "./features/pr-collapse-expand";
import { injectContributorCard, cleanupContributorCard } from "./features/contributor-card";
import { reserveInfoRowSkeletons } from "./lib/info-row-skeleton";
import { applyPageMarker, syncListLayout } from "./lib/page-marker";
import { injectTrendingLink } from "./features/trending-link";
import { cleanupFeedPagination, observeFeedPagination } from "./features/feed-auto-load";

const FEATURE_KEYS = [
  "feature-issue-comment-preview",
  "feature-pr-branch-names",
  "feature-pr-conflict-indicator",
  "feature-pr-review-status",
  "feature-pr-diff-stats",
  "feature-pr-release",
  "feature-pr-file-tree-diff-stats",
  "feature-action-failure",
  "feature-release-tab",
  "feature-release-downloads-count",
  "feature-pr-file-preview",
  "feature-pr-label-position",
  "feature-pr-approve-now",
  "feature-default-sort",
  "feature-commit-tags",
  "feature-commit-diff-stats",
  "feature-commit-compare",
  "feature-trending-link",
  "feature-feed-auto-load",
  "feature-watch-fork-star-popup",
  "feature-pr-collapse-expand",
  "feature-contributor-card",
] as const;

type FeatureKey = (typeof FEATURE_KEYS)[number];

// CSS classes used by each feature's injected elements
const FEATURE_CLASSES: Record<FeatureKey, string[]> = {
  "feature-action-failure": ["better-github-action-failure"],
  "feature-issue-comment-preview": [],
  "feature-pr-file-tree-diff-stats": ["better-github-file-tree-diff-stats"],
  "feature-pr-branch-names": ["better-github-branch-badge", "bg-skeleton-pill--branch"],
  "feature-pr-conflict-indicator": ["better-github-conflict-indicator"],
  "feature-pr-review-status": ["better-github-review-status"],
  "feature-pr-release": ["better-github-pr-release"],
  "feature-pr-diff-stats": ["better-github-diff-stats", "bg-skeleton-pill--pr-diff"],
  "feature-pr-file-preview": [],
  "feature-release-tab": ["better-github-releases-tab"],
  "feature-release-downloads-count": ["better-github-asset-downloads"],
  "feature-pr-label-position": ["better-github-label-prefix"],
  "feature-pr-approve-now": ["better-github-approve-now", "better-github-approve-dialog-overlay"],
  "feature-default-sort": [],
  "feature-commit-tags": ["better-github-commit-tag"],
  "feature-commit-diff-stats": ["better-github-commit-diff-stats", "bg-skeleton-pill--commit-diff"],
  "feature-commit-compare": ["better-github-commit-compare"],
  "feature-feed-auto-load": [],
  "feature-trending-link": ["better-github-trending-nav"],
  "feature-watch-fork-star-popup": ["bg-wfs-popup"],
  "feature-pr-collapse-expand": ["better-github-toggle-tree", "better-github-collapse-expand"],
  "feature-contributor-card": ["better-github-contributor-card"],
};

// Features that hold teardown state (observers, listeners) beyond their injected
// DOM run a cleanup hook on disable, before removeFeatureElements() strips their
// elements by class.
const FEATURE_CLEANUPS: Partial<Record<FeatureKey, () => void>> = {
  "feature-action-failure": cleanupActionFailures,
  "feature-commit-compare": cleanupCommitCompare,
  "feature-issue-comment-preview": cleanupIssueCommentPreviews,
  "feature-pr-diff-stats": cleanupPRDiffStats,
  "feature-pr-file-preview": () => setPRFilePreviews(false),
  "feature-pr-release": cleanupPRRelease,
  "feature-pr-file-tree-diff-stats": cleanupPRFileTreeDiffStats,
  "feature-pr-conflict-indicator": cleanupPRConflictIndicator,
  "feature-pr-label-position": cleanupPRLabelPosition,
  "feature-watch-fork-star-popup": cleanupWatchForkStarPopup,
  "feature-release-downloads-count": cleanupReleaseAssetDownloads,
  "feature-contributor-card": cleanupContributorCard,
  "feature-feed-auto-load": cleanupFeedPagination,
};

function isExtensionValid(): boolean {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

function getFeatureFlags(): Promise<Record<FeatureKey, boolean>> {
  return new Promise((resolve) => {
    if (!isExtensionValid()) {
      // Extension context invalidated — default all to enabled
      const flags = {} as Record<FeatureKey, boolean>;
      for (const key of FEATURE_KEYS) flags[key] = true;
      return resolve(flags);
    }
    chrome.storage.local.get([...FEATURE_KEYS], (result) => {
      const flags = {} as Record<FeatureKey, boolean>;
      for (const key of FEATURE_KEYS) {
        flags[key] = result[key] !== false;
      }
      syncListLayout(flags);
      resolve(flags);
    });
  });
}

export function removeFeatureElements(key: FeatureKey): void {
  for (const cls of FEATURE_CLASSES[key]) {
    document.querySelectorAll(`.${cls}`).forEach((el) => {
      const item = el.closest("[data-bg-info-row-item]") ?? el;
      const row = item.parentElement;
      item.remove();
      if (row?.classList.contains("better-github-info-row") && !row.childElementCount) row.remove();
    });
  }
}

function injectFeature(key: FeatureKey): void {
  switch (key) {
    case "feature-action-failure":
      injectActionFailures();
      break;
    case "feature-issue-comment-preview":
      injectIssueCommentPreviews();
      break;
    case "feature-pr-file-tree-diff-stats":
      injectPRFileTreeDiffStats();
      break;
    case "feature-pr-branch-names":
      injectPRBranchNames();
      break;
    case "feature-pr-conflict-indicator":
      injectPRConflictIndicator();
      break;
    case "feature-pr-review-status":
      injectPRReviewStatus();
      break;
    case "feature-pr-release":
      injectPRRelease();
      break;
    case "feature-pr-diff-stats":
      injectPRDiffStats();
      break;
    case "feature-pr-file-preview":
      setPRFilePreviews(true);
      break;
    case "feature-release-tab":
      injectReleasesTab();
      break;
    case "feature-release-downloads-count":
      void injectReleaseAssetDownloads();
      break;
    case "feature-pr-label-position":
      injectPRLabelPosition();
      break;
    case "feature-pr-approve-now":
      injectPRApproveNow();
      break;
    case "feature-default-sort":
      applyDefaultSort();
      break;
    case "feature-commit-tags":
      injectCommitTags();
      break;
    case "feature-commit-diff-stats":
      injectCommitDiffStats();
      break;
    case "feature-commit-compare":
      injectCommitCompare();
      break;
    case "feature-trending-link":
      injectTrendingLink();
      break;
    case "feature-feed-auto-load":
      observeFeedPagination();
      break;
    case "feature-watch-fork-star-popup":
      injectWatchForkStarPopup();
      break;
    case "feature-pr-collapse-expand":
      injectPRCollapseExpand();
      break;
    case "feature-contributor-card":
      injectContributorCard();
      break;
  }
}

// Load once per document; onChanged keeps these preferences current. A React
// re-render should not wait for storage again before restoring the badges.
const preferences = Promise.all([initLocale(), getFeatureFlags()]);

// React to toggle changes in real-time (no refresh needed)
if (isExtensionValid()) {
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local") return;
    const [, flags] = await preferences;
    // Picked-up on the next injection/navigation; a refresh re-renders all text.
    if (LOCALE_KEY in changes) {
      setLocale((changes[LOCALE_KEY].newValue as LocalePref) ?? "en");
    }
    const changedKeys = FEATURE_KEYS.filter((key) => key in changes);
    for (const key of changedKeys) {
      flags[key] = changes[key].newValue !== false;
      if (flags[key]) {
        injectFeature(key);
      } else {
        FEATURE_CLEANUPS[key]?.();
        removeFeatureElements(key);
      }
    }
    if (changedKeys.length) syncListLayout(flags);
  });
}

// On each navigation, inject enabled features
onPageReady(async () => {
  // Keep <html data-bg-page> in sync with the current URL so
  // skeleton-reserve.css matches the right row selector after SPA navs.
  applyPageMarker();

  const [, flags] = await preferences;

  // Always-on features
  injectFileAgeColor();
  injectNumberCopy();

  // Reserve row height with skeleton placeholders before any async fetch starts
  // — avoids layout-shift "flash" when real badges arrive.
  reserveInfoRowSkeletons(flags);

  // File name disambiguation shares the tree observer even with totals off.
  if (!flags["feature-pr-file-tree-diff-stats"]) injectPRFileTreeDiffStats(false);
  for (const key of FEATURE_KEYS) {
    if (flags[key]) {
      injectFeature(key);
    }
  }
});

setupFileLocationCopy();
startNavigation();
