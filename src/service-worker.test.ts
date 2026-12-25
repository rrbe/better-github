import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceWorkerRequest, ServiceWorkerResponse } from "./lib/messages";

type SendResponse = (response: ServiceWorkerResponse<unknown>) => void;
type MessageListener = (
  request: unknown,
  sender: unknown,
  sendResponse: SendResponse,
) => boolean | void;
type ChangedListener = (changes: Record<string, unknown>, area: string) => void;

interface ChromeMockState {
  localStore: Record<string, unknown>;
  sessionStore: Record<string, unknown>;
  messageListeners: MessageListener[];
  changedListeners: ChangedListener[];
}

function createChromeMock(token = ""): ChromeMockState {
  const state: ChromeMockState = {
    localStore: token ? { githubToken: token } : {},
    sessionStore: {},
    messageListeners: [],
    changedListeners: [],
  };

  const chromeMock = {
    runtime: {
      onMessage: {
        addListener: vi.fn((listener: MessageListener) => {
          state.messageListeners.push(listener);
        }),
      },
      openOptionsPage: vi.fn(),
    },
    action: {
      onClicked: {
        addListener: vi.fn(),
      },
    },
    storage: {
      local: {
        get: vi.fn((keys: string | string[], callback: (result: Record<string, unknown>) => void) => {
          if (Array.isArray(keys)) {
            callback(Object.fromEntries(keys.map((key) => [key, state.localStore[key]])));
            return;
          }
          callback({ [keys]: state.localStore[keys] });
        }),
      },
      session: {
        get: vi.fn(async (keys: string | string[] | null) => {
          if (keys === null) return { ...state.sessionStore };
          if (Array.isArray(keys)) {
            return Object.fromEntries(keys.map((key) => [key, state.sessionStore[key]]));
          }
          return { [keys]: state.sessionStore[keys] };
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(state.sessionStore, items);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            delete state.sessionStore[key];
          }
        }),
        clear: vi.fn(async () => {
          for (const key of Object.keys(state.sessionStore)) {
            delete state.sessionStore[key];
          }
        }),
      },
      onChanged: {
        addListener: vi.fn((listener: ChangedListener) => {
          state.changedListeners.push(listener);
        }),
      },
    },
  };

  vi.stubGlobal("chrome", chromeMock);
  return state;
}

async function loadWorker(token = ""): Promise<ChromeMockState> {
  const state = createChromeMock(token);
  await import("./service-worker");
  expect(state.messageListeners).toHaveLength(1);
  return state;
}

function sendMessage(
  listener: MessageListener,
  request: ServiceWorkerRequest,
): Promise<ServiceWorkerResponse<unknown>> {
  return new Promise((resolve) => {
    const keepAlive = listener(request, {}, resolve);
    expect(keepAlive).toBe(true);
  });
}

function jsonResponse(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    statusText: init.statusText,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("service worker", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns follower and following counts from the cached user profile request", async () => {
    const state = await loadWorker();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      if (String(input) === "https://api.github.com/users/octocat") {
        return jsonResponse({
          created_at: "2020-01-01T00:00:00Z",
          followers: 30000,
          following: 100000,
          public_repos: 5,
        });
      }
      return jsonResponse({ total_count: 0 });
    });
    const request: ServiceWorkerRequest = { type: "FETCH_CONTRIBUTOR_INFO", login: "octocat" };

    const first = await sendMessage(state.messageListeners[0], request);
    const second = await sendMessage(state.messageListeners[0], request);

    expect(first).toMatchObject({
      ok: true,
      data: { followers: 30000, following: 100000, hasToken: false },
    });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(4); // one user profile and three existing PR searches
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/users/"))).toHaveLength(1);
  });

  it("shares a single request across PR UI parameters and keeps commit ranges separate", async () => {
    const {
      messageListeners: [listener],
    } = await loadWorker();
    const path = "/owner/repo/pull/42/changes";
    const get = (view: string) =>
      sendMessage(listener, { type: "FETCH_PR_FILE_DIFF_SUMMARIES", view });
    const diffSummaries = [{ path: "src/a.ts", linesAdded: 9, linesDeleted: 1 }];
    vi.mocked(fetch).mockImplementation(async () =>
      jsonResponse({ payload: { pullRequestsChangesRoute: { diffSummaries } } }),
    );
    const results = await Promise.all([
      get(path + "?panel=activity"),
      get(path + "?future=1#file"),
    ]);
    for (const result of results) expect(result).toEqual({ ok: true, data: diffSummaries });
    await get(path);
    await get(path + "/abc?layout=split");
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      "https://github.com" + path,
      "https://github.com" + path + "/abc",
    ]);
    expect(await get("https://example.com" + path)).toMatchObject({ ok: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("restores classic totals for one diff path until the session cache expires", async () => {
    const {
      messageListeners: [listener],
    } = await loadWorker();
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    const path = "/owner/repo/pull/42/files";
    const get = (view: string) =>
      sendMessage(listener, { type: "GET_CLASSIC_DIRECTORY_TOTALS", view });
    await sendMessage(listener, {
      type: "SAVE_CLASSIC_DIRECTORY_TOTALS",
      view: path + "?old=1",
      totals: [["#diff-a #diff-b", 12, 5]],
    });
    expect(await get(path + "?future=1#diff-a")).toEqual({
      ok: true,
      data: [["#diff-a #diff-b", 12, 5]],
    });
    expect(await get(path + "/abc")).toEqual({ ok: true, data: [] });
    now.mockReturnValue(1000 + 5 * 60 * 1000 + 1);
    expect(await get(path)).toEqual({ ok: true, data: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("coalesces concurrent requests and caches successful PR branch responses", async () => {
    const state = await loadWorker();
    const fetchDeferred = deferred<Response>();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockReturnValue(fetchDeferred.promise);

    const request: ServiceWorkerRequest = {
      type: "FETCH_PR_BRANCHES",
      owner: "owner",
      repo: "repo",
      prNumbers: [7],
      state: "open",
      page: 1,
    };
    const first = sendMessage(state.messageListeners[0], request);
    const second = sendMessage(state.messageListeners[0], request);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fetchDeferred.resolve(jsonResponse([{ number: 7, head: { ref: "feature/a" }, base: { ref: "main", repo: { default_branch: "main" } } }]));

    expect(await first).toEqual({ ok: true, data: [{ number: 7, headRef: "feature/a" }] });
    expect(await second).toEqual({ ok: true, data: [{ number: 7, headRef: "feature/a" }] });
    expect(state.sessionStore["cache:branches:owner/repo:open:1"]).toMatchObject({
      data: [{ number: 7, headRef: "feature/a" }],
    });
  });

  it("returns fresh cached data without fetching", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    const state = await loadWorker();
    state.sessionStore["cache:branches:owner/repo:open:1"] = {
      data: [{ number: 1, headRef: "cached" }],
      timestamp: 900,
    };

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_BRANCHES",
      owner: "owner",
      repo: "repo",
      prNumbers: [1],
      state: "open",
      page: 1,
    });

    expect(response).toEqual({ ok: true, data: [{ number: 1, headRef: "cached" }] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("expires stale cache entries before fetching", async () => {
    vi.spyOn(Date, "now").mockReturnValue(10 * 60 * 1000);
    const state = await loadWorker();
    state.sessionStore["cache:branches:owner/repo:open:1"] = {
      data: [{ number: 1, headRef: "stale" }],
      timestamp: 0,
    };
    vi.mocked(fetch).mockResolvedValue(jsonResponse([{ number: 2, head: { ref: "fresh" }, base: { ref: "dev", repo: { default_branch: "dev" } } }]));

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_BRANCHES",
      owner: "owner",
      repo: "repo",
      prNumbers: [2],
      state: "open",
      page: 1,
    });

    expect(response).toEqual({ ok: true, data: [{ number: 2, headRef: "fresh" }] });
    expect(state.sessionStore["cache:branches:owner/repo:open:1"]).toMatchObject({
      data: [{ number: 2, headRef: "fresh" }],
    });
  });

  it("fetches branches by visible PR number when the list page response does not match", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        data: {
          repository: {
            pr_7: { headRefName: "feature/a", baseRefName: "dev", baseRepository: { defaultBranchRef: { name: "dev" } } },
            pr_8: { headRefName: "fix/b", baseRefName: "testing", baseRepository: { defaultBranchRef: { name: "dev" } } },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_BRANCHES",
      owner: "owner",
      repo: "repo",
      prNumbers: [8, 7],
      state: "open",
      page: 1,
    });

    expect(response).toEqual({
      ok: true,
      data: [
        { number: 7, headRef: "feature/a" },
        { number: 8, headRef: "fix/b", baseRef: "testing" },
      ],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://api.github.com/graphql");
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
  });

  it("falls back to exact REST requests for public filtered lists", async () => {
    const state = await loadWorker();
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ number: 7, head: { ref: "feature/a" }, base: { ref: "stable", repo: { default_branch: "main" } } }));

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_BRANCHES",
      owner: "owner",
      repo: "repo",
      prNumbers: [7],
      state: "open",
      page: 1,
    });

    expect(response).toEqual({
      ok: true,
      data: [{ number: 7, headRef: "feature/a", baseRef: "stable" }],
    });
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(
      "https://api.github.com/repos/owner/repo/pulls/7",
    );
  });

  it("does not call GraphQL-backed endpoints without a token", async () => {
    const state = await loadWorker();

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_DIFF_STATS",
      owner: "owner",
      repo: "repo",
      prNumbers: [1],
    });

    expect(response).toEqual({ ok: true, data: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back to REST tags when GraphQL returns errors", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ errors: [{ message: "nope" }] }))
      .mockResolvedValueOnce(jsonResponse([{ name: "v1.0.0", commit: { sha: "abc" } }]));

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_REPO_TAGS",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({ ok: true, data: [{ name: "v1.0.0", commitSha: "abc" }] });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(
      "https://api.github.com/repos/owner/repo/tags?per_page=100&page=1",
    );
  });

  it("clears both review caches after approving a PR", async () => {
    const state = await loadWorker("token");
    state.sessionStore["cache:reviews:owner/repo:1,2"] = { data: [], timestamp: 1 };
    state.sessionStore["cache:reviewdetails:owner/repo:1"] = { data: [], timestamp: 1 };
    state.sessionStore["cache:branches:owner/repo:open:1"] = { data: [], timestamp: 1 };
    vi.mocked(fetch).mockResolvedValue(jsonResponse({}));

    const response = await sendMessage(state.messageListeners[0], {
      type: "APPROVE_PR",
      owner: "owner",
      repo: "repo",
      prNumber: 1,
      body: "Looks good",
    });
    await Promise.resolve();

    expect(response).toEqual({ ok: true, data: { success: true } });
    // Both the count cache and the detail cache for this repo are invalidated...
    expect(state.sessionStore["cache:reviews:owner/repo:1,2"]).toBeUndefined();
    expect(state.sessionStore["cache:reviewdetails:owner/repo:1"]).toBeUndefined();
    // ...but unrelated caches survive.
    expect(state.sessionStore["cache:branches:owner/repo:open:1"]).toBeDefined();
  });

  it("clears session cache when the token changes", async () => {
    const state = await loadWorker("old-token");
    state.sessionStore["cache:branches:owner/repo:open:1"] = { data: [], timestamp: 1 };

    state.changedListeners[0]({ githubToken: { oldValue: "old-token", newValue: "new-token" } }, "local");

    expect(state.sessionStore).toEqual({});
  });

  it("keeps the session cache for non-token changes and other storage areas", async () => {
    const state = await loadWorker("token");
    state.sessionStore["cache:branches:owner/repo:open:1"] = { data: [], timestamp: 1 };

    // A feature toggle in local storage — not the token.
    state.changedListeners[0](
      { "feature-pr-branch-names": { oldValue: true, newValue: false } },
      "local",
    );
    // A token change, but in the sync area rather than local.
    state.changedListeners[0]({ githubToken: { oldValue: "token", newValue: "next" } }, "sync");

    expect(state.sessionStore["cache:branches:owner/repo:open:1"]).toBeDefined();
  });

  it("maps GraphQL review threads into counts only (no eager detail payload)", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: {
          repository: {
            pr_1: {
              reviewThreads: {
                totalCount: 3,
                // The list query asks for `isResolved` only — no path/author/body.
                nodes: [{ isResolved: true }, { isResolved: true }, { isResolved: false }],
              },
            },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_REVIEW_STATUSES",
      owner: "owner",
      repo: "repo",
      prNumbers: [1],
    });

    expect(response).toEqual({
      ok: true,
      data: [{ number: 1, totalThreads: 3, resolvedThreads: 2 }],
    });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://api.github.com/graphql");
    // The list query must NOT pull the heavy per-thread fields.
    const listBody = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string).query as string;
    expect(listBody).not.toContain("bodyText");
    expect(listBody).not.toContain("comments(");
  });

  it("maps GraphQL mergeability for conflict indicators", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: {
          repository: {
            pr_1: { state: "OPEN", mergeable: "CONFLICTING" },
            pr_2: { state: "OPEN", mergeable: "MERGEABLE" },
            pr_3: { state: "OPEN", mergeable: "UNKNOWN" },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_CONFLICT_STATUSES",
      owner: "owner",
      repo: "repo",
      prNumbers: [3, 1, 2],
    });

    expect(response).toEqual({
      ok: true,
      data: [
        { number: 1, state: "OPEN", mergeable: "CONFLICTING" },
        { number: 2, state: "OPEN", mergeable: "MERGEABLE" },
        { number: 3, state: "OPEN", mergeable: "UNKNOWN" },
      ],
    });
    const query = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string).query as string;
    expect(query).toContain("state");
    expect(query).toContain("mergeable");
    expect(query).not.toContain("mergeStateStatus");
  });

  it("fetches a single PR's unresolved thread details on demand", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: {
          repository: {
            pr_1: {
              reviewThreads: {
                nodes: [
                  { isResolved: true, isOutdated: false, path: "a.ts", line: 1, originalLine: 1, comments: { nodes: [{ author: { login: "alice" }, bodyText: "done", url: "u1" }] } },
                  { isResolved: true, isOutdated: false, path: "b.ts", line: 2, originalLine: 2, comments: { nodes: [{ author: { login: "bob" }, bodyText: "ok", url: "u2" }] } },
                  // Outdated: `line` is null, so the position falls back to `originalLine`.
                  { isResolved: false, isOutdated: true, path: "src/c.ts", line: null, originalLine: 42,
                    comments: { totalCount: 1, nodes: [{ author: { login: "carol" }, bodyText: "needs a null check", url: "u3" }] },
                    latestReply: { nodes: [{ author: { login: "carol" }, bodyText: "needs a null check" }] } },
                ],
              },
            },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_REVIEW_THREAD_DETAILS",
      owner: "owner",
      repo: "repo",
      prNumber: 1,
    });

    // Only the single unresolved thread is returned; resolved ones are dropped.
    expect(response).toEqual({
      ok: true,
      data: [
        { path: "src/c.ts", line: 42, isOutdated: true, author: "carol", snippet: "needs a null check", url: "u3" },
      ],
    });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://api.github.com/graphql");
  });

  it("tolerates detail threads with missing author / path / comments", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: {
          repository: {
            pr_1: {
              reviewThreads: {
                nodes: [
                  { isResolved: false, isOutdated: false, path: null, line: null, comments: { nodes: [{ author: null, bodyText: "", url: "" }] } },
                ],
              },
            },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_REVIEW_THREAD_DETAILS",
      owner: "owner",
      repo: "repo",
      prNumber: 1,
    });

    expect(response).toEqual({
      ok: true,
      data: [{ path: "", line: null, isOutdated: false, author: "", snippet: "", url: "" }],
    });
  });

  it("normalizes commit SHAs and parses GraphQL commit diff stats", async () => {
    const SHA = "0123456789abcdef0123456789abcdef01234567";
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: { repository: { [`c_${SHA}`]: { additions: 10, deletions: 2, changedFilesIfAvailable: 3 } } },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_COMMIT_DIFF_STATS",
      owner: "owner",
      repo: "repo",
      shas: [SHA.toUpperCase(), "not-a-sha"],
    });

    // Uppercase SHA is lowercased; the invalid one is filtered out before the query.
    expect(response).toEqual({
      ok: true,
      data: [{ sha: SHA, additions: 10, deletions: 2, changedFiles: 3 }],
    });
  });

  it("maps the stargazers REST payload", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ permissions: { admin: true } }))
      .mockResolvedValueOnce(jsonResponse([
        { user: { login: "octocat", avatar_url: "https://a/o.png", name: "Octo Cat" }, starred_at: "2026-01-01T00:00:00Z" },
        { user: { login: "mona", avatar_url: "https://a/m.png", name: null }, starred_at: "2026-01-02T00:00:00Z" },
      ]));

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_STARGAZERS",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({
      ok: true,
      data: [
        { login: "octocat", avatarUrl: "https://a/o.png", name: "Octo Cat", starredAt: "2026-01-01T00:00:00Z" },
        { login: "mona", avatarUrl: "https://a/m.png", name: null, starredAt: "2026-01-02T00:00:00Z" },
      ],
    });
  });

  it.each([
    ["FETCH_STARGAZERS", "/stargazers"],
    ["FETCH_WATCHERS", "/subscribers"],
  ] as const)("skips %s for repositories without collaborator access", async (type, path) => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ permissions: { pull: true, push: false } }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type,
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({ ok: true, data: { restricted: true } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://api.github.com/repos/owner/repo");
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes(path))).toBe(false);
  });

  it("maps the forks REST payload", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse([
        {
          owner: { login: "octocat", avatar_url: "https://a/o.png" },
          full_name: "octocat/repo",
          description: "a fork",
          stargazers_count: 5,
        },
      ]),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_FORKS",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({
      ok: true,
      data: [
        { owner: "octocat", ownerAvatarUrl: "https://a/o.png", fullName: "octocat/repo", description: "a fork", stargazersCount: 5 },
      ],
    });
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain("/repos/owner/repo/forks");
  });

  it("finds the first stable release containing the PR across release branches", async () => {
    const state = await loadWorker("token");
    const sha = "a".repeat(40);
    const request = {
      type: "FETCH_PR_RELEASE", owner: "owner", repo: "repo", prNumber: 7,
      merge: { sha, mergedAt: "2026-06-03T00:00:00Z" },
    } as const;
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse([
        { tag_name: "draft", draft: true, published_at: null },
        { tag_name: "v3", published_at: "2026-06-10T00:00:00Z" },
        { tag_name: "release/2", published_at: "2026-06-07T00:00:00Z" },
        { tag_name: "v1.1", published_at: "2026-06-05T00:00:00Z" },
        { tag_name: "v2-rc.1", prerelease: true, published_at: "2026-06-04T00:00:00Z" },
        { tag_name: "v1", published_at: "2026-06-02T00:00:00Z" },
      ]))
      .mockResolvedValueOnce(jsonResponse({ status: "diverged" }))
      .mockResolvedValueOnce(jsonResponse({ status: "ahead" }));

    const response = await sendMessage(state.messageListeners[0], request);
    expect(response).toEqual({ ok: true, data: "release/2" });
    expect(await sendMessage(state.messageListeners[0], request)).toEqual(response);
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/repos/owner/repo/releases",
      `/repos/owner/repo/compare/${sha}...v1.1`,
      `/repos/owner/repo/compare/${sha}...release%2F2`,
    ]);
  });

  it("matches later releases in bulk when the first releases are on other branches", async () => {
    const state = await loadWorker();
    const sha = "a".repeat(40);
    const releases = [6, 5, 4, 3, 2, 1].map((day) => ({
      tag_name: `v${day}`, published_at: `2026-01-0${day}T12:00:00Z`,
    }));
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse(releases));
    for (let i = 0; i < 3; i++) fetchMock.mockResolvedValueOnce(jsonResponse({ status: "diverged" }));
    fetchMock.mockResolvedValueOnce(new Response(
      '<a href="/o/r/releases/tag/v6">v6</a><a href="/o/r/releases/tag/v5">v5</a>',
    ));
    const result = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_RELEASE", owner: "o", repo: "r", prNumber: 1,
      merge: { sha, mergedAt: "2026-01-01T00:00:00Z" },
    });
    expect(result).toEqual({ ok: true, data: "v5" });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`https://github.com/o/r/branch_commits/${sha}`);
  });

  it("seeks to an old PR and continues to a newer page after a prerelease", async () => {
    const state = await loadWorker();
    const fetchMock = vi.mocked(fetch);
    const page = (day: number, prerelease = false) => new Response(
      JSON.stringify([{ tag_name: `v${day}`, published_at: `2026-01-0${day}T12:00:00Z`, prerelease }]),
      { headers: { Link: '<https://api.github.com/repos/o/r/releases?per_page=10&page=8>; rel="last"' } },
    );
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ merged_at: "2026-01-04T00:00:00Z", merge_commit_sha: "b".repeat(40) }))
      .mockResolvedValueOnce(page(8))
      .mockResolvedValueOnce(page(4, true))
      .mockResolvedValueOnce(page(2))
      .mockResolvedValueOnce(page(3))
      .mockResolvedValueOnce(page(5))
      .mockResolvedValueOnce(jsonResponse({ status: "identical" }));
    expect(await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_RELEASE", owner: "o", repo: "r", prNumber: 5,
    })).toEqual({ ok: true, data: "v5" });
    expect(fetchMock.mock.calls.slice(1, -1).map(([url]) =>
      new URL(String(url)).searchParams.get("page"),
    )).toEqual(["1", "5", "7", "6", "4"]);
  });

  it("does not compare tags for a merged PR newer than all stable releases", async () => {
    const state = await loadWorker();
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([
      { tag_name: "v2-rc", published_at: "2026-03-03T00:00:00Z", prerelease: true },
      { tag_name: "v1", published_at: "2026-01-01T00:00:00Z" },
    ]));
    const result = await sendMessage(state.messageListeners[0], {
      type: "FETCH_PR_RELEASE", owner: "o", repo: "r", prNumber: 3,
      merge: { sha: "a".repeat(40), mergedAt: "2026-02-02T00:00:00Z" },
    });
    expect(result).toEqual({ ok: true, data: null });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("fetches a release by tag and keeps zero-download assets", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        tag_name: "release/1.0",
        assets: [
          { name: "app.zip", download_count: 42 },
          { name: "empty.zip", download_count: 0 },
        ],
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_RELEASE_DOWNLOADS",
      owner: "owner",
      repo: "repo",
      tag: "release/1.0",
    });

    expect(response).toEqual({
      ok: true,
      data: [
        { tag: "release/1.0", name: "app.zip", downloadCount: 42 },
        { tag: "release/1.0", name: "empty.zip", downloadCount: 0 },
      ],
    });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      "https://api.github.com/repos/owner/repo/releases/tags/release%2F1.0",
    );
  });

  it("fetches the release totalCount through GraphQL when a token is available", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ data: { repository: { releases: { totalCount: 22 } } } }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_RELEASE_COUNT",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({ ok: true, data: 22 });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("https://api.github.com/graphql");
    expect(init).toMatchObject({ method: "POST" });
    const body = JSON.parse(String(init?.body));
    expect(body.variables).toEqual({ owner: "owner", repo: "repo" });
    expect(body.query).toContain("releases(first: 1)");
    expect(body.query).toContain("totalCount");
  });

  it("derives anonymous release counts from REST pagination", async () => {
    const state = await loadWorker();
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify([{ id: 1 }]), {
        headers: {
          Link: '<https://api.github.com/repositories/1/releases?per_page=1&page=2>; rel="next", <https://api.github.com/repositories/1/releases?per_page=1&page=22>; rel="last"',
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_RELEASE_COUNT",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({ ok: true, data: 22 });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      "https://api.github.com/repos/owner/repo/releases?per_page=1&page=1",
    );
  });

  it.each([
    ["a non-OK response", new Response(null, { status: 403 })],
    ["GraphQL errors", jsonResponse({ errors: [{ type: "RATE_LIMITED" }] })],
  ])("falls back to REST release counts after %s", async (_failure, graphqlResponse) => {
    const state = await loadWorker("token");
    vi.mocked(fetch)
      .mockResolvedValueOnce(graphqlResponse)
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: 1 }]), {
          headers: {
            Link: '<https://api.github.com/repositories/1/releases?per_page=1&page=7>; rel="last"',
          },
        }),
      );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_RELEASE_COUNT",
      owner: "owner",
      repo: "repo",
    });

    expect(response).toEqual({ ok: true, data: 7 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(
      "https://api.github.com/repos/owner/repo/releases?per_page=1&page=1",
    );
  });

  it("caches a zero release count and silently returns null on API failure", async () => {
    const state = await loadWorker();
    vi.mocked(fetch).mockResolvedValue(jsonResponse([]));
    const request: ServiceWorkerRequest = {
      type: "FETCH_RELEASE_COUNT",
      owner: "owner",
      repo: "repo",
    };

    expect(await sendMessage(state.messageListeners[0], request)).toEqual({ ok: true, data: 0 });
    expect(await sendMessage(state.messageListeners[0], request)).toEqual({ ok: true, data: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);

    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));
    const failed = await sendMessage(state.messageListeners[0], {
      ...request,
      repo: "failed",
    });
    expect(failed).toEqual({ ok: true, data: null });
    expect(await sendMessage(state.messageListeners[0], { ...request, repo: "failed" })).toEqual({
      ok: true,
      data: null,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("reads tag commit OIDs from the GraphQL refs response", async () => {
    const state = await loadWorker("token");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        data: {
          repository: {
            refs: {
              nodes: [
                { name: "v2.0.0", target: { oid: "sha-lightweight" } },
                { name: "v1.0.0", target: { target: { oid: "sha-annotated" } } },
              ],
            },
          },
        },
      }),
    );

    const response = await sendMessage(state.messageListeners[0], {
      type: "FETCH_REPO_TAGS",
      owner: "owner",
      repo: "repo",
    });

    // Lightweight tags carry oid directly; annotated tags nest it under target.target.
    expect(response).toEqual({
      ok: true,
      data: [
        { name: "v2.0.0", commitSha: "sha-lightweight" },
        { name: "v1.0.0", commitSha: "sha-annotated" },
      ],
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

});
