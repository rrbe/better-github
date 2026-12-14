export interface PRFileDiffSummary {
  path: string;
  linesAdded: number;
  linesDeleted: number;
}

export function parsePRFileDiffSummaries(json: string): PRFileDiffSummary[] | null {
  let data: {
    payload?: {
      pullRequestsChangesWithRangeRoute?: { diffSummaries?: unknown };
      pullRequestsChangesRoute?: { diffSummaries?: unknown };
    };
  } | null;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const payload = data?.payload;
  const route = payload?.pullRequestsChangesWithRangeRoute ?? payload?.pullRequestsChangesRoute;
  const entries = route?.diffSummaries;
  if (!Array.isArray(entries)) return null;
  const summaries: PRFileDiffSummary[] = [];
  for (const entry of entries) {
    if (
      typeof entry?.path !== "string" ||
      !Number.isInteger(entry.linesAdded) ||
      !Number.isInteger(entry.linesDeleted) ||
      entry.linesAdded < 0 ||
      entry.linesDeleted < 0
    ) {
      return null;
    }
    const { path, linesAdded, linesDeleted } = entry;
    summaries.push({ path, linesAdded, linesDeleted });
  }
  return summaries;
}
