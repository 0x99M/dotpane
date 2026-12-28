// TC-DB-006: migrations that were part of a release are immutable (forward-only, TDD §16.2).

/** Paths whose content at the release differs from now, or that were deleted since. */
export function changedReleasedMigrations(
  released: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>,
): string[] {
  return [...released.entries()]
    .filter(([path, content]) => current.get(path) !== content)
    .map(([path]) => path);
}
