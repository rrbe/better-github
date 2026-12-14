export function isFeatureEnabled(key: string, value: unknown): boolean {
  return key === "feature-pr-base-branch-names" ? value === true : value !== false;
}
