// `pnpm lint` in pieces (scripts/lint.ts, OQ-159). One ESLint process over the whole repository
// keeps every package's type information in memory at once, which took up to 6 GB. A process for
// each package, one after another, needs only what the largest package needs. Together the
// pieces are exactly `eslint .`: every package folder, then everything that is not in one.

/** The folders whose sub-folders are the workspace's packages. */
export const PACKAGE_ROOTS = ['apps', 'packages', 'tooling'] as const;

export interface LintChunk {
  /** Shown before the piece runs. */
  label: string;
  /** What ESLint is given, after its own options. */
  args: string[];
}

/**
 * The pieces, from the sub-folders found under each of PACKAGE_ROOTS. The last piece is the
 * rest: the root's own files, `scripts/`, `tests/`, and any file that sits directly in `apps/`,
 * `packages/` or `tooling/`. It is `eslint .` with the package folders left out, so a new folder
 * anywhere is linted by one piece or the other without this list being touched.
 */
export function lintChunks(
  folders: Readonly<Record<(typeof PACKAGE_ROOTS)[number], readonly string[]>>,
): LintChunk[] {
  const packages = PACKAGE_ROOTS.flatMap((root) =>
    [...folders[root]].sort().map((name) => `${root}/${name}`),
  );
  return [
    ...packages.map((path) => ({
      label: path,
      // A package with nothing to lint (configuration only) is not a mistake.
      args: ['--no-error-on-unmatched-pattern', path],
    })),
    {
      label: 'the rest',
      args: [...PACKAGE_ROOTS.flatMap((root) => ['--ignore-pattern', `${root}/*/`]), '.'],
    },
  ];
}
