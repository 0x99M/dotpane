// TC-STA-007 / CLAUDE.md rule 5: every runtime dependency has a justification in docs/DEPENDENCIES.md.

export interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
}

/** Names listed as the first column of a markdown table row: | `name` | ... */
export function documentedDependencies(markdown: string): Set<string> {
  return new Set([...markdown.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((m) => m[1] ?? ''));
}

export function undocumentedDependencies(
  packages: readonly { path: string; json: PackageJson }[],
  markdown: string,
): string[] {
  const documented = documentedDependencies(markdown);
  return packages.flatMap(({ path, json }) =>
    Object.entries(json.dependencies ?? {})
      .filter(([dep, range]) => !range.startsWith('workspace:') && !documented.has(dep))
      .map(([dep]) => `${path}: ${dep}`),
  );
}
