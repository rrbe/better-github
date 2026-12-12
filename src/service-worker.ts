import type {
  ServiceWorkerRequest,
  ActionFailure,
  IssueComment,
  ServiceWorkerResponse,
  PRBranchInfo,
  PRMerge,
  PRConflictStatus,
  PRReviewStatus,
  ReviewThreadDetail,
  PRDiffStats,
  CommitDiffStats,
  PRApproveResult,
  TagInfo,
  StargazerInfo,
  WatcherInfo,
  SocialList,
  ForkInfo,
  ReleaseAssetDownload,
  ContributorInfo,
} from "./lib/messages";
import { parsePRFileDiffSummaries, type PRFileDiffSummary } from "./lib/pr-file-diff-summaries";

const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const CACHE_MISS = Symbol("cache-miss");

// In-memory map of in-flight fetches to coalesce concurrent requests for the same key
const inflight = new Map<string, Promise<unknown>>();

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

async function getCached<T>(key: string): Promise<T | typeof CACHE_MISS> {
  const result = await chrome.storage.session.get(key);
  const entry = result[key] as CacheEntry<T> | undefined;
  if (!entry) return CACHE_MISS;
  if (Date.now() - entry.timestamp > CACHE_TTL) {
    chrome.storage.session.remove(key);
    return CACHE_MISS;
  }
  return entry.data;
}

async function setCache<T>(key: string, data: T): Promise<void> {
  await chrome.storage.session.set({ [key]: { data, timestamp: Date.now() } });
}

async function cachedFetch<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const cached = await getCached<T>(key);
  if (cached !== CACHE_MISS) return cached;

  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;

  const promise = fetcher()
    .then(async (data) => {
      await setCache(key, data);
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

function getToken(): Promise<string> {
  return new Promise((resolve) => {
    chrome.storage.local.get<{ githubToken?: string }>("githubToken", (result) => {
      resolve(result.githubToken || "");
    });
  });
}

// Headers for an anonymous-capable GitHub REST call: the given Accept media
// type, plus a Bearer token when one is set (raises the rate limit on public
// repos; required for private ones).
function restHeaders(
  token: string,
  accept = "application/vnd.github.v3+json",
): Record<string, string> {
  const headers: Record<string, string> = { Accept: accept };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

// Issue comments are ordered oldest first. The list count gives us the last
// page directly at one comment per page, and changes the cache key on reply.
function fetchIssueComment(
  owner: string,
  repo: string,
  issue: number,
  count: number,
): Promise<IssueComment | null> {
  return cachedFetch(`cache:issue-comment:${owner}/${repo}:${issue}:${count}`, async () => {
    const url = `https://api.github.com/repos/${owner}/${repo}/issues/${issue}/comments?per_page=1&page=${count}`;
    const response = await fetch(url, {
      headers: restHeaders(await getToken(), "application/vnd.github.text+json"),
    });
    if (!response.ok) throw new Error(`Issue comments request returned ${response.status}`);
    const [comment] = await response.json();
    if (!comment) return null;
    return {
      author: comment.user?.login ?? "",
      text: comment.body_text.slice(0, 600),
      url: comment.html_url,
    };
  });
}

interface WorkflowJob {
  id: number;
  name: string;
  conclusion: string;
  steps: { number: number; name: string; conclusion: string }[];
}

// Show one actionable link per run, even when a whole build matrix fails.
async function fetchActionFailure(owner: string, repo: string, runId: string): Promise<ActionFailure | null> {
  return cachedFetch(`cache:action-failure:${owner}/${repo}:${runId}`, async () => {
    const headers = restHeaders(await getToken());
    const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/jobs`;
    for (let page = 1; ; page++) {
      const response = await fetch(`${url}?page=${page}`, { headers });
      if (!response.ok) throw new Error(`Workflow jobs request returned ${response.status}`);
      const { jobs }: { jobs: WorkflowJob[] } = await response.json();
      for (const job of jobs) {
        if (job.conclusion !== "failure") continue;
        const step = job.steps?.find((s) => s.conclusion === "failure");
        if (step) return { jobId: job.id, job: job.name, step: step.name, number: step.number };
      }
      if (!response.headers.get("link")?.includes('rel="next"')) return null;
    }
  });
}

async function fetchPRFileDiffSummaries(view: string): Promise<PRFileDiffSummary[]> {
  const url = new URL(view, "https://github.com");
  if (
    url.origin !== "https://github.com" ||
    !/^\/[^/]+\/[^/]+\/pull\/\d+\/(changes|files)(\/.*)?$/.test(url.pathname)
  ) {
    throw new Error("Invalid PR changes route");
  }

  return cachedFetch(`cache:pr-file-diff-summaries:${url.pathname}${url.search}`, async () => {
    const response = await fetch(url, {
      credentials: "include",
      headers: { Accept: "application/json" },
      redirect: "error",
    });
    if (!response.ok) throw new Error(`PR changes request returned ${response.status}`);
    const summaries = parsePRFileDiffSummaries(await response.text());
    if (!summaries) throw new Error("Missing PR file diff summaries");
    return summaries;
  });
}

function branchInfo(number: number, headRef: string, baseRef: string, defaultRef?: string): PRBranchInfo {
  return defaultRef && baseRef !== defaultRef ? { number, headRef, baseRef } : { number, headRef };
}

function restBranchInfo(pr: {
  number: number;
  head: { ref: string };
  base: { ref: string; repo: { default_branch: string } };
}): PRBranchInfo {
  return branchInfo(pr.number, pr.head.ref, pr.base.ref, pr.base.repo.default_branch);
}

async function fetchPRBranches(
  owner: string,
  repo: string,
  state: string,
  page: number,
  prNumbers: number[],
): Promise<PRBranchInfo[]> {
  const requested = [...new Set(prNumbers)].sort((a, b) => a - b);
  if (requested.length === 0) return [];

  const token = await getToken();
  if (token) {
    return fetchGraphQLBatch<number, PRBranchInfo>({
      cachePrefix: "branches",
      owner,
      repo,
      keys: requested,
      token,
      aliasFor: (number) => `pr_${number}`,
      buildNodeQuery: (number) => `pullRequest(number: ${number}) {
        headRefName
        baseRefName
        baseRepository { defaultBranchRef { name } }
      }`,
      parseNode: (number, pr) => {
        const base = pr.baseRepository as { defaultBranchRef: { name: string } | null };
        return typeof pr.headRefName === "string"
          ? branchInfo(number, pr.headRefName, pr.baseRefName as string, base.defaultBranchRef?.name)
          : null;
      },
    });
  }

  const cacheKey = `cache:branches:${owner}/${repo}:${state}:${page}`;
  const pageBranches = await cachedFetch<PRBranchInfo[]>(cacheKey, async () => {
    const perPage = 30;
    const url = `https://api.github.com/repos/${owner}/${repo}/pulls?state=${state}&sort=updated&direction=desc&page=${page}&per_page=${perPage}`;

    const response = await fetch(url, { headers: restHeaders(token) });

    if (!response.ok) {
      console.error(`[Better GitHub] API error: ${response.status} ${response.statusText}`);
      return [];
    }

    const pulls = await response.json();
    return pulls.map(restBranchInfo);
  });

  const missing = requested.filter(
    (number) => !pageBranches.some((branch) => branch.number === number),
  );
  const exactBranches = await Promise.all(
    missing.map((number) =>
      cachedFetch<PRBranchInfo[]>(`cache:branches:${owner}/${repo}:pr:${number}`, async () => {
        const response = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
          { headers: restHeaders(token) },
        );
        if (!response.ok) {
          console.error(`[Better GitHub] API error: ${response.status} ${response.statusText}`);
          return [];
        }
        return [restBranchInfo(await response.json())];
      }),
    ),
  );
  return pageBranches.concat(...exactBranches);
}

interface GraphQLBatchSpec<K extends string | number, V> {
  cachePrefix: string;
  owner: string;
  repo: string;
  keys: K[];
  token?: string;
  aliasFor: (k: K) => string;
  buildNodeQuery: (k: K) => string;
  parseNode: (k: K, node: Record<string, unknown>) => V | null;
}

async function fetchGraphQLBatch<K extends string | number, V>(
  spec: GraphQLBatchSpec<K, V>,
): Promise<V[]> {
  if (spec.keys.length === 0) return [];

  const token = spec.token ?? (await getToken());
  if (!token) return [];

  const cacheKey = `cache:${spec.cachePrefix}:${spec.owner}/${spec.repo}:${spec.keys.join(",")}`;
  return cachedFetch<V[]>(cacheKey, async () => {
    const entries = spec.keys
      .map((k) => `    ${spec.aliasFor(k)}: ${spec.buildNodeQuery(k)}`)
      .join("\n");

    const query = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
${entries}
  }
}`;

    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        variables: { owner: spec.owner, repo: spec.repo },
      }),
    });

    if (!response.ok) {
      console.error(`[Better GitHub] GraphQL error: ${response.status} ${response.statusText}`);
      return [];
    }

    const json = await response.json();
    if (json.errors) {
      console.error("[Better GitHub] GraphQL errors:", json.errors);
      return [];
    }

    const repoData = json.data?.repository as
      | Record<string, Record<string, unknown> | null>
      | undefined;
    if (!repoData) return [];

    const results: V[] = [];
    for (const k of spec.keys) {
      const node = repoData[spec.aliasFor(k)];
      if (!node) continue;
      const parsed = spec.parseNode(k, node);
      if (parsed !== null) results.push(parsed);
    }
    return results;
  });
}

// Per-PR cap on how many review threads we enumerate, for both the count query
// and the detail query. GraphQL can't filter reviewThreads by isResolved
// server-side, so the detail query over-fetches up to this many and drops the
// resolved ones client-side; `totalCount` keeps the badge count accurate even
// when a PR has more threads than this.
const MAX_REVIEW_THREADS = 100;

async function fetchPRReviewStatuses(
  owner: string,
  repo: string,
  prNumbers: number[],
): Promise<PRReviewStatus[]> {
  return fetchGraphQLBatch<number, PRReviewStatus>({
    cachePrefix: "reviews",
    owner,
    repo,
    keys: [...prNumbers].sort((a, b) => a - b),
    aliasFor: (n) => `pr_${n}`,
    // List-page badges only need counts, so this batch query stays cheap: just
    // `totalCount` plus a per-thread `isResolved`. The heavy path/author/body
    // details are fetched lazily, one PR at a time, when a badge's popover is
    // actually opened (see fetchPRReviewThreadDetails).
    buildNodeQuery: (n) => `pullRequest(number: ${n}) {
      reviewThreads(first: ${MAX_REVIEW_THREADS}) {
        totalCount
        nodes {
          isResolved
        }
      }
    }`,
    parseNode: (n, pr) => {
      const threads = pr.reviewThreads as {
        totalCount: number;
        nodes: Array<{ isResolved: boolean }>;
      };
      const resolvedThreads = threads.nodes.filter((t) => t.isResolved).length;
      return { number: n, totalThreads: threads.totalCount, resolvedThreads };
    },
  });
}

async function fetchPRConflictStatuses(
  owner: string,
  repo: string,
  prNumbers: number[],
): Promise<PRConflictStatus[]> {
  return fetchGraphQLBatch<number, PRConflictStatus>({
    cachePrefix: "conflicts",
    owner,
    repo,
    keys: [...prNumbers].sort((a, b) => a - b),
    aliasFor: (n) => `pr_${n}`,
    buildNodeQuery: (n) => `pullRequest(number: ${n}) {
      state
      mergeable
    }`,
    parseNode: (n, pr) => {
      const state = pr.state;
      const mergeable = pr.mergeable;
      if (
        (state !== "OPEN" && state !== "CLOSED" && state !== "MERGED") ||
        (mergeable !== "CONFLICTING" && mergeable !== "MERGEABLE" && mergeable !== "UNKNOWN")
      ) {
        return null;
      }
      return { number: n, state, mergeable };
    },
  });
}

async function fetchPRReviewThreadDetails(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<ReviewThreadDetail[]> {
  const batched = await fetchGraphQLBatch<number, ReviewThreadDetail[]>({
    cachePrefix: "reviewdetails",
    owner,
    repo,
    keys: [prNumber],
    aliasFor: (n) => `pr_${n}`,
    buildNodeQuery: (n) => `pullRequest(number: ${n}) {
      reviewThreads(first: ${MAX_REVIEW_THREADS}) {
        nodes {
          isResolved
          isOutdated
          path
          line
          originalLine
          comments(first: 1) {
            totalCount
            nodes {
              author { login }
              bodyText
              url
            }
          }
          latestReply: comments(last: 1) {
            nodes { author { login } bodyText }
          }
        }
      }
    }`,
    parseNode: (_n, pr) => {
      const threads = pr.reviewThreads as {
        nodes: Array<{
          isResolved: boolean;
          isOutdated: boolean;
          path: string | null;
          line: number | null;
          originalLine: number | null;
          comments: {
            totalCount: number;
            nodes: Array<{ author: { login: string } | null; bodyText: string; url: string }>;
          };
          latestReply: {
            nodes: Array<{ author: { login: string } | null; bodyText: string }>;
          };
        }>;
      };
      return threads.nodes
        .filter((t) => !t.isResolved)
        .map((t) => {
          const first = t.comments?.nodes?.[0];
          const reply = t.comments?.totalCount > 1 ? t.latestReply.nodes[0] : null;
          return {
            path: t.path ?? "",
            // Outdated threads carry their position in `originalLine`, not `line`.
            line: t.line ?? t.originalLine ?? null,
            isOutdated: t.isOutdated,
            author: first?.author?.login ?? "",
            snippet: first?.bodyText ?? "",
            url: first?.url ?? "",
            latestReply: reply
              ? { author: reply.author?.login ?? "", snippet: reply.bodyText }
              : undefined,
          };
        });
    },
  });
  return batched[0] ?? [];
}

// A list preview only needs the first few file summaries, never full patches.
async function fetchPRFilePreview(owner: string, repo: string, prNumber: number) {
  const [files] = await fetchGraphQLBatch<number, PRFileDiffSummary[]>({
    cachePrefix: "pr-file-preview",
    owner,
    repo,
    keys: [prNumber],
    aliasFor: (n) => `pr_${n}`,
    buildNodeQuery: (n) => `pullRequest(number: ${n}) {
      files(first: 8) {
        nodes { path linesAdded: additions linesDeleted: deletions }
      }
    }`,
    parseNode: (_n, pr) => (pr.files as { nodes: PRFileDiffSummary[] } | null)?.nodes ?? null,
  });
  return files ?? [];
}

async function fetchPRDiffStats(
  owner: string,
  repo: string,
  prNumbers: number[],
): Promise<PRDiffStats[]> {
  return fetchGraphQLBatch<number, PRDiffStats>({
    cachePrefix: "diffstats",
    owner,
    repo,
    keys: [...prNumbers].sort((a, b) => a - b),
    aliasFor: (n) => `pr_${n}`,
    buildNodeQuery: (n) => `pullRequest(number: ${n}) {
      additions
      deletions
      changedFiles
    }`,
    parseNode: (n, pr) => ({
      number: n,
      additions: pr.additions as number,
      deletions: pr.deletions as number,
      changedFiles: pr.changedFiles as number,
    }),
  });
}

async function fetchCommitDiffStats(
  owner: string,
  repo: string,
  shas: string[],
): Promise<CommitDiffStats[]> {
  const normalized = shas
    .map((s) => s.toLowerCase())
    .filter((s) => /^[0-9a-f]{40}$/.test(s))
    .sort();

  return fetchGraphQLBatch<string, CommitDiffStats>({
    cachePrefix: "commitdiffstats",
    owner,
    repo,
    keys: normalized,
    aliasFor: (sha) => `c_${sha}`,
    buildNodeQuery: (sha) => `object(oid: "${sha}") {
      ... on Commit {
        additions
        deletions
        changedFilesIfAvailable
      }
    }`,
    parseNode: (sha, commit) => ({
      sha,
      additions: commit.additions as number,
      deletions: commit.deletions as number,
      changedFiles: (commit.changedFilesIfAvailable as number | null | undefined) ?? null,
    }),
  });
}

async function approvePR(
  owner: string,
  repo: string,
  prNumber: number,
  body?: string,
): Promise<PRApproveResult> {
  const token = await getToken();
  if (!token)
    return {
      success: false,
      error: "No token configured. Please set a GitHub token in the extension settings.",
    };

  const url = `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}/reviews`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        event: "APPROVE",
        body: body || "",
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const msg =
        (data as { message?: string }).message || `${response.status} ${response.statusText}`;
      return { success: false, error: msg };
    }

    // Fire-and-forget: invalidate both review caches (counts + detail) for this repo
    chrome.storage.session
      .get(null)
      .then((all) => {
        const keys = Object.keys(all).filter(
          (k) =>
            k.startsWith(`cache:reviews:${owner}/${repo}:`) ||
            k.startsWith(`cache:reviewdetails:${owner}/${repo}:`),
        );
        if (keys.length > 0) chrome.storage.session.remove(keys);
      })
      .catch(() => {});

    return { success: true };
  } catch (err) {
    console.error("[Better GitHub] Failed to approve PR:", err);
    return { success: false, error: "Network error" };
  }
}

async function fetchRepoTagsViaRest(
  owner: string,
  repo: string,
  token: string,
): Promise<TagInfo[]> {
  const headers = restHeaders(token);

  const allTags: TagInfo[] = [];
  const maxPages = 3;

  for (let page = 1; page <= maxPages; page++) {
    const url = `https://api.github.com/repos/${owner}/${repo}/tags?per_page=100&page=${page}`;
    const response = await fetch(url, { headers });

    if (!response.ok) {
      console.error(`[Better GitHub] Tags REST error: ${response.status} ${response.statusText}`);
      break;
    }

    const tags: Array<{ name: string; commit: { sha: string } }> = await response.json();
    if (tags.length === 0) break;

    for (const tag of tags) {
      allTags.push({ name: tag.name, commitSha: tag.commit.sha });
    }

    if (tags.length < 100) break;
  }

  return allTags;
}

async function fetchRepoTags(owner: string, repo: string): Promise<TagInfo[]> {
  const cacheKey = `cache:tags:${owner}/${repo}`;
  return cachedFetch<TagInfo[]>(cacheKey, async () => {
    const token = await getToken();

    // GraphQL requires auth — fall back to anonymous REST when no token is set
    if (!token) return fetchRepoTagsViaRest(owner, repo, "");

    const query = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    refs(refPrefix: "refs/tags/", first: 100, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) {
      nodes {
        name
        target {
          ... on Commit { oid }
          ... on Tag {
            target {
              ... on Commit { oid }
            }
          }
        }
      }
    }
  }
}`;

    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        variables: { owner, repo },
      }),
    });

    if (!response.ok) {
      console.error(
        `[Better GitHub] Tags GraphQL error: ${response.status} ${response.statusText}`,
      );
      return fetchRepoTagsViaRest(owner, repo, token);
    }

    const json = await response.json();
    if (json.errors) {
      console.error("[Better GitHub] Tags GraphQL errors:", json.errors);
      return fetchRepoTagsViaRest(owner, repo, token);
    }

    const nodes = json.data?.repository?.refs?.nodes as
      | Array<{ name: string; target: { oid?: string; target?: { oid?: string } } }>
      | undefined;
    if (!nodes) return [];

    const tags: TagInfo[] = [];
    for (const node of nodes) {
      const sha = node.target.oid ?? node.target.target?.oid;
      if (sha) tags.push({ name: node.name, commitSha: sha });
    }
    return tags;
  });
}

async function canAccessSocialLists(owner: string, repo: string, token: string): Promise<boolean> {
  if (!token) return false;

  const cacheKey = `cache:social-list-access:${owner}/${repo}`;
  const result = await cachedFetch<{ allowed: boolean }>(cacheKey, async () => {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: restHeaders(token),
    });
    if (!response.ok) return { allowed: false };

    const data: {
      permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean };
    } = await response.json();
    const permissions = data.permissions;
    // `pull` is true for every public repository visitor, so only elevated
    // permissions prove that the token belongs to an admin or collaborator.
    return {
      allowed: Boolean(
        permissions?.admin ||
          permissions?.maintain ||
          permissions?.push ||
          permissions?.triage,
      ),
    };
  });
  return result.allowed;
}

async function fetchStargazers(
  owner: string,
  repo: string,
): Promise<SocialList<StargazerInfo>> {
  const token = await getToken();
  if (!(await canAccessSocialLists(owner, repo, token))) return { restricted: true };

  const cacheKey = `cache:stargazers:${owner}/${repo}`;
  return cachedFetch<SocialList<StargazerInfo>>(cacheKey, async () => {
    const headers = restHeaders(token, "application/vnd.github.star+json");
    const url = `https://api.github.com/repos/${owner}/${repo}/stargazers?per_page=30`;
    const response = await fetch(url, { headers });

    if (!response.ok) {
      console.error(
        `[Better GitHub] Stargazers API error: ${response.status} ${response.statusText}`,
      );
      return response.status === 403 || response.status === 404 ? { restricted: true } : [];
    }

    const data: Array<{
      user: { login: string; avatar_url: string; name?: string | null };
      starred_at: string;
    }> = await response.json();
    return data.map((item) => ({
      login: item.user.login,
      avatarUrl: item.user.avatar_url,
      name: item.user.name || null,
      starredAt: item.starred_at,
    }));
  });
}

async function fetchWatchers(
  owner: string,
  repo: string,
): Promise<SocialList<WatcherInfo>> {
  const token = await getToken();
  if (!(await canAccessSocialLists(owner, repo, token))) return { restricted: true };

  const cacheKey = `cache:watchers:${owner}/${repo}`;
  return cachedFetch<SocialList<WatcherInfo>>(cacheKey, async () => {
    const headers = restHeaders(token);
    const url = `https://api.github.com/repos/${owner}/${repo}/subscribers?per_page=30`;
    const response = await fetch(url, { headers });

    if (!response.ok) {
      console.error(
        `[Better GitHub] Watchers API error: ${response.status} ${response.statusText}`,
      );
      return response.status === 403 || response.status === 404 ? { restricted: true } : [];
    }

    const data: Array<{ login: string; avatar_url: string; name?: string | null }> =
      await response.json();
    return data.map((user) => ({
      login: user.login,
      avatarUrl: user.avatar_url,
      name: user.name || null,
    }));
  });
}

async function fetchForks(owner: string, repo: string): Promise<ForkInfo[]> {
  const cacheKey = `cache:forks:${owner}/${repo}`;
  return cachedFetch<ForkInfo[]>(cacheKey, async () => {
    const headers = restHeaders(await getToken());
    const url = `https://api.github.com/repos/${owner}/${repo}/forks?sort=newest&per_page=30`;
    const response = await fetch(url, { headers });

    if (!response.ok) {
      console.error(`[Better GitHub] Forks API error: ${response.status} ${response.statusText}`);
      return [];
    }

    const data: Array<{
      owner: { login: string; avatar_url: string };
      full_name: string;
      description: string | null;
      stargazers_count: number;
    }> = await response.json();
    return data.map((fork) => ({
      owner: fork.owner.login,
      ownerAvatarUrl: fork.owner.avatar_url,
      fullName: fork.full_name,
      description: fork.description,
      stargazersCount: fork.stargazers_count,
    }));
  });
}

interface RawRelease {
  tag_name: string;
  assets?: Array<{ name: string; download_count: number }>;
}

interface ReleaseCountGraphQLResponse {
  data?: {
    repository?: {
      releases?: { totalCount?: number };
    } | null;
  };
  errors?: unknown[];
}

function parseLastPage(linkHeader: string): number | null {
  for (const part of linkHeader.split(",")) {
    if (!part.includes('rel="last"')) continue;
    const url = part.match(/<([^>]+)>/)?.[1];
    if (!url) return null;
    const page = Number(new URL(url).searchParams.get("page"));
    return Number.isInteger(page) && page > 0 ? page : null;
  }
  return null;
}

async function fetchReleaseCount(owner: string, repo: string): Promise<number | null> {
  const cacheKey = `cache:releasecount:${owner}/${repo}`;
  return cachedFetch<number | null>(cacheKey, async () => {
    const token = await getToken();

    if (token) {
      const query = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    releases(first: 1) {
      totalCount
    }
  }
}`;
      const response = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, variables: { owner, repo } }),
      });
      if (response.ok) {
        const json = (await response.json()) as ReleaseCountGraphQLResponse;
        if (!json.errors) {
          const count = json.data?.repository?.releases?.totalCount;
          return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null;
        }
      }
    }

    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/releases?per_page=1&page=1`,
      { headers: restHeaders(token, "application/vnd.github+json") },
    );
    if (!response.ok) return null;

    const releases = await response.json();
    if (!Array.isArray(releases)) return null;

    const linkHeader = response.headers.get("Link");
    if (!linkHeader) return releases.length;
    return parseLastPage(linkHeader);
  });
}

interface ReleaseSummary {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
}

// Keep release notes and asset lists out of the session cache. Several PRs in
// the same repository often land on the same release page.
function fetchReleasePage(repository: string, page: number, headers: Record<string, string>) {
  return cachedFetch(`cache:release-page:${repository}:${page}`, async () => {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/releases?per_page=10&page=${page}`,
      { headers },
    );
    if (!response.ok) throw new Error(`Release list returned ${response.status}`);
    const releases: ReleaseSummary[] = await response.json();
    const published = [];
    for (const release of releases) {
      if (release.draft || !release.published_at) continue;
      published.push({
        tag: release.tag_name,
        time: Date.parse(release.published_at),
        prerelease: release.prerelease,
      });
    }
    published.sort((a, b) => a.time - b.time);
    const last = parseLastPage(response.headers.get("Link") ?? "") ?? page;
    return { published, last };
  });
}

async function fetchContainingTags(repository: string, sha: string) {
  const response = await fetch(`https://github.com/${repository}/branch_commits/${sha}`, {
    credentials: "include",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  if (!response.ok) throw new Error(`Commit tags returned ${response.status}`);
  const links = (await response.text()).matchAll(/href="[^"]*?\/releases\/tag\/([^"]+)"/g);
  return new Set(Array.from(links, (link) => decodeURIComponent(link[1])));
}

async function fetchPRRelease(owner: string, repo: string, prNumber: number, merge?: PRMerge) {
  const repository = `${owner}/${repo}`;
  const api = `https://api.github.com/repos/${repository}`;
  return cachedFetch(`cache:pr-release:${repository}:${prNumber}`, async () => {
    const headers = restHeaders(await getToken());
    // A client-side navigation can leave the previous PR's embedded data in place.
    if (!merge) {
      const response = await fetch(`${api}/pulls/${prNumber}`, { headers });
      if (!response.ok) throw new Error(`Pull request returned ${response.status}`);
      const pr = await response.json();
      if (!pr.merged_at) return null;
      merge = { sha: pr.merge_commit_sha, mergedAt: pr.merged_at };
    }
    const since = Date.parse(merge.mergedAt);
    if (!Number.isFinite(since) || !/^[0-9a-f]{40}$/.test(merge.sha)) return null;

    // Pages run newest first. Seek to the page containing the merge date
    // instead of reading the whole history for an old PR.
    let page = 1;
    let { published, last } = await fetchReleasePage(repository, page, headers);
    if (published[0]?.time < since) last = 1;
    while (page < last) {
      const middle = Math.ceil((page + last) / 2);
      const candidate = await fetchReleasePage(repository, middle, headers);
      const newest = candidate.published.at(-1);
      if (!newest || newest.time >= since) {
        page = middle;
        published = candidate.published;
      } else {
        last = middle - 1;
      }
    }

    // A maintenance release published after the merge may be on another
    // branch. Compare the actual merge SHA to each candidate tag.
    let comparisons = 0;
    let containingTags: Set<string> | undefined;
    for (;;) {
      for (const { tag, time, prerelease } of published) {
        if (time < since || prerelease) continue;
        // Long-lived branches can have hundreds of unrelated releases. After
        // the first few misses, check the remaining tags in one GitHub lookup.
        if (comparisons === 3) {
          containingTags ??= await fetchContainingTags(repository, merge.sha);
          if (!containingTags.size) return null;
          if (containingTags.has(tag)) return tag;
          continue;
        }
        // GitHub only includes file patches on page 1. We need just the status.
        const ref = `${merge.sha}...${encodeURIComponent(tag)}`;
        comparisons++;
        const response = await fetch(`${api}/compare/${ref}?per_page=1&page=2`, { headers });
        if (!response.ok) throw new Error(`Release comparison returned ${response.status}`);
        const { status } = await response.json();
        if (status === "ahead" || status === "identical") return tag;
      }
      if (--page === 0) return null;
      published = (await fetchReleasePage(repository, page, headers)).published;
    }
  });
}

async function fetchReleaseDownloads(
  owner: string,
  repo: string,
  tag: string,
): Promise<ReleaseAssetDownload[]> {
  const cacheKey = `cache:releasedl:${owner}/${repo}:tag:${tag}`;
  return cachedFetch<ReleaseAssetDownload[]>(cacheKey, async () => {
    const headers = restHeaders(await getToken(), "application/vnd.github+json");
    const url = `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`;
    const response = await fetch(url, { headers });

    if (!response.ok) {
      console.error(
        `[Better GitHub] Release downloads API error: ${response.status} ${response.statusText}`,
      );
      return [];
    }

    const release: RawRelease = await response.json();
    if (!release.tag_name || !Array.isArray(release.assets)) return [];
    return release.assets.map((asset) => ({
      tag: release.tag_name,
      name: asset.name,
      downloadCount: asset.download_count,
    }));
  });
}

// --- Contributor profile card ---
//
// Objective facts about an account, fetched lazily on hover (one user at a
// time). Each piece is cached independently so hovering the same user again —
// or on a different repo — reuses what it can. Search/GraphQL failures degrade
// to 0/null, which makes the card simply omit that row rather than show a wrong
// number. See docs/contributor-profile-card.md.

// Run a Search-issues query and return its total_count; 0 on any failure so the
// card omits the affected row instead of rendering a misleading value.
async function searchCount(query: string, token: string): Promise<number> {
  const url = `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&per_page=1`;
  try {
    const response = await fetch(url, { headers: restHeaders(token) });
    if (!response.ok) return 0;
    const data: { total_count?: number } = await response.json();
    return typeof data.total_count === "number" ? data.total_count : 0;
  } catch {
    return 0;
  }
}

interface UserProfile {
  createdAt: string;
  followers: number;
  following: number;
  publicRepos: number;
}

async function fetchUserProfile(login: string, token: string): Promise<UserProfile | null> {
  return cachedFetch<UserProfile | null>(`cache:contrib:user:v2:${login}`, async () => {
    const response = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, {
      headers: restHeaders(token),
    });
    if (!response.ok) return null;
    const data: { created_at?: string; followers?: number; following: number; public_repos?: number } =
      await response.json();
    if (!data.created_at) return null;
    return {
      createdAt: data.created_at,
      followers: data.followers ?? 0,
      following: data.following,
      publicRepos: data.public_repos ?? 0,
    };
  });
}

async function fetchContributionsLastYear(login: string, token: string): Promise<number | null> {
  if (!token) return null;
  return cachedFetch<number | null>(`cache:contrib:cal:${login}`, async () => {
    const query = `query($login: String!) {
  user(login: $login) {
    contributionsCollection { contributionCalendar { totalContributions } }
  }
}`;
    try {
      const response = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { login } }),
      });
      if (!response.ok) return null;
      const json = await response.json();
      const total =
        json?.data?.user?.contributionsCollection?.contributionCalendar?.totalContributions;
      return typeof total === "number" ? total : null;
    } catch {
      return null;
    }
  });
}

// The author's `author_association` to the current repo, read off their latest
// issue/PR here (GitHub computes it live, so any one reflects current standing).
// REST core limit, not the tighter Search limit. null on no-access/none/failure.
async function fetchRepoAssociation(
  login: string,
  owner: string,
  repo: string,
  token: string,
): Promise<string | null> {
  return cachedFetch<string | null>(`cache:contrib:assoc:${login}:${owner}/${repo}`, async () => {
    const url =
      `https://api.github.com/repos/${owner}/${repo}/issues` +
      `?creator=${encodeURIComponent(login)}&state=all&per_page=1`;
    try {
      const response = await fetch(url, { headers: restHeaders(token) });
      if (!response.ok) return null;
      const data: Array<{ author_association?: string }> = await response.json();
      const assoc = Array.isArray(data) ? data[0]?.author_association : undefined;
      return typeof assoc === "string" ? assoc : null;
    } catch {
      return null;
    }
  });
}

async function fetchContributorInfo(
  login: string,
  owner?: string,
  repo?: string,
): Promise<ContributorInfo | null> {
  const token = await getToken();

  const profile = await fetchUserProfile(login, token);
  if (!profile) return null; // unknown user / rate-limited — no card

  const [prTotal, prMerged, prClosed, repoAssociation, contributionsLastYear] = await Promise.all([
    cachedFetch<number>(`cache:contrib:prtotal:${login}`, () =>
      searchCount(`type:pr author:${login}`, token),
    ),
    cachedFetch<number>(`cache:contrib:prmerged:${login}`, () =>
      searchCount(`type:pr author:${login} is:merged`, token),
    ),
    cachedFetch<number>(`cache:contrib:prclosed:${login}`, () =>
      searchCount(`type:pr author:${login} is:closed is:unmerged`, token),
    ),
    owner && repo
      ? fetchRepoAssociation(login, owner, repo, token)
      : Promise.resolve<string | null>(null),
    fetchContributionsLastYear(login, token),
  ]);

  return {
    login,
    createdAt: profile.createdAt,
    followers: profile.followers,
    following: profile.following,
    publicRepos: profile.publicRepos,
    prTotal,
    prMerged,
    prClosed,
    repoAssociation,
    contributionsLastYear,
    hasToken: Boolean(token),
  };
}

async function handleMessage(
  request: ServiceWorkerRequest,
): Promise<ServiceWorkerResponse<unknown>> {
  switch (request.type) {
    case "FETCH_ISSUE_COMMENT":
      return {
        ok: true,
        data: await fetchIssueComment(request.owner, request.repo, request.issue, request.count),
      };
    case "FETCH_ACTION_FAILURE":
      return { ok: true, data: await fetchActionFailure(request.owner, request.repo, request.runId) };
    case "FETCH_PR_BRANCHES":
      return {
        ok: true,
        data: await fetchPRBranches(request.owner, request.repo, request.state, request.page, request.prNumbers),
      };
    case "FETCH_PR_CONFLICT_STATUSES":
      return {
        ok: true,
        data: await fetchPRConflictStatuses(request.owner, request.repo, request.prNumbers),
      };
    case "FETCH_PR_REVIEW_STATUSES":
      return {
        ok: true,
        data: await fetchPRReviewStatuses(request.owner, request.repo, request.prNumbers),
      };
    case "FETCH_PR_REVIEW_THREAD_DETAILS":
      return {
        ok: true,
        data: await fetchPRReviewThreadDetails(request.owner, request.repo, request.prNumber),
      };
    case "FETCH_PR_DIFF_STATS":
      return {
        ok: true,
        data: await fetchPRDiffStats(request.owner, request.repo, request.prNumbers),
      };
    case "FETCH_PR_FILE_PREVIEW":
      return { ok: true, data: await fetchPRFilePreview(request.owner, request.repo, request.prNumber) };
    case "FETCH_PR_RELEASE":
      return {
        ok: true,
        data: await fetchPRRelease(request.owner, request.repo, request.prNumber, request.merge),
      };
    case "FETCH_PR_FILE_DIFF_SUMMARIES":
      return { ok: true, data: await fetchPRFileDiffSummaries(request.view) };
    case "FETCH_COMMIT_DIFF_STATS":
      return {
        ok: true,
        data: await fetchCommitDiffStats(request.owner, request.repo, request.shas),
      };
    case "APPROVE_PR":
      return {
        ok: true,
        data: await approvePR(request.owner, request.repo, request.prNumber, request.body),
      };
    case "FETCH_REPO_TAGS":
      return { ok: true, data: await fetchRepoTags(request.owner, request.repo) };
    case "FETCH_STARGAZERS":
      return { ok: true, data: await fetchStargazers(request.owner, request.repo) };
    case "FETCH_WATCHERS":
      return { ok: true, data: await fetchWatchers(request.owner, request.repo) };
    case "FETCH_FORKS":
      return { ok: true, data: await fetchForks(request.owner, request.repo) };
    case "FETCH_RELEASE_COUNT":
      return { ok: true, data: await fetchReleaseCount(request.owner, request.repo) };
    case "FETCH_RELEASE_DOWNLOADS":
      return {
        ok: true,
        data: await fetchReleaseDownloads(request.owner, request.repo, request.tag),
      };
    case "FETCH_CONTRIBUTOR_INFO":
      return {
        ok: true,
        data: await fetchContributorInfo(request.login, request.owner, request.repo),
      };
    default:
      return { ok: false, error: "Unknown message type" };
  }
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  handleMessage(request as ServiceWorkerRequest)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

// Clear all cached API responses when the GitHub token changes
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "githubToken" in changes) {
    chrome.storage.session.clear();
  }
});
