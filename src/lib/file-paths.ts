// Count paths once per file, even when several review threads refer to it.
export function shortestFilePaths(files: Iterable<string>): Map<string, string> {
  const paths = new Set(files);
  const counts = new Map<string, number>();
  for (const path of paths) {
    let suffix = path;
    while (suffix) {
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
      const slash = suffix.indexOf("/");
      if (slash < 0) break;
      suffix = suffix.slice(slash + 1);
    }
  }

  const names = new Map<string, string>();
  for (const path of paths) {
    let slash = path.lastIndexOf("/");
    while (slash > 0 && counts.get(path.slice(slash + 1))! > 1) {
      slash = path.lastIndexOf("/", slash - 1);
    }
    names.set(path, path.slice(slash + 1));
  }
  return names;
}
