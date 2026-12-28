// Which services a production deploy rebuilds (`pnpm deploy:prod`, scripts/lib/deploy.ts).
// A service is skipped only when the deployment live on Railway is the one this machine recorded
// after a passing G9, and no file its image is built from changed since that commit. Anything
// unknown (no record, a deployment made elsewhere, a rollback, a commit not on main) deploys.

/** Railway service → the workspace package its Dockerfile builds (`turbo prune <package>`). */
export const SERVICE_PACKAGES: Readonly<Record<string, string>> = {
  egress: '@dotpane/egress',
  api: '@dotpane/api',
  usercontent: '@dotpane/usercontent',
  web: '@dotpane/web',
  'jobs-cleanup': '@dotpane/jobs',
  'jobs-rollup': '@dotpane/jobs',
  // The api's image with another start command (TDD §18, FR-16.8).
  'jobs-referrals': '@dotpane/api',
};

/**
 * Folders outside a service's own packages that its Dockerfile copies into the image. They
 * count as that service's files: a change there rebuilds it, and its upload keeps them, though
 * the package they sit in is otherwise left out. (A `COPY --from=prune /app/<folder>` that is
 * not listed here fails the test: the release would upload without the folder.)
 */
export const SERVICE_EXTRAS: Readonly<Record<string, readonly string[]>> = {
  // The Gallery's pictures, made by the site from the panes' code and served by the app at
  // /pane-pictures/ (OQ-116, screen 12).
  web: ['apps/site/public/gallery'],
};

/**
 * Deploy waves, in order; services in one wave deploy in parallel. egress goes first so a new
 * api never talks to an old egress; api next because its pre-deploy command migrates the
 * database the others read (jobs-referrals runs the api's image but no pre-deploy, so it waits
 * for that migration), and web may call routes only the new api has. LR-80: usercontent has a
 * wave of its own before web, so the new web never names a runtime usercontent can't serve yet
 * (a 404 there is not kept, but the frame fails until it loads again).
 */
export const WAVES: readonly (readonly string[])[] = [
  ['egress'],
  ['api'],
  ['usercontent'],
  ['web', 'jobs-cleanup', 'jobs-rollup', 'jobs-referrals'],
];

export interface WorkspacePackage {
  name: string;
  /** Repository-relative directory, no trailing slash (`packages/db`). */
  dir: string;
  /** Names of the workspace packages it depends on (dependencies and devDependencies). */
  deps: readonly string[];
}

/**
 * Files no deployed image is built from or runs. A test file inside a package is copied into the
 * image by `turbo prune` but never built or run: the tsconfig.build.json files exclude them, and
 * Next builds only what web's routes import.
 */
const NOT_IN_ANY_IMAGE: readonly RegExp[] = [
  /^docs\//,
  /^tests\//,
  /^scripts\//,
  /^\.github\//,
  /^tooling\/vitest\//,
  /^tooling\/e2e-tls\//,
  /^apps\/site\//,
  /^[^/]+\.md$/,
  /^(\.gitignore|\.gitleaks\.toml|\.prettierignore|\.prettierrc\.json)$/,
  /^(eslint\.config\.js|vitest\.config\.ts|docker-compose\.yml)$/,
  /\.test\.tsx?$/,
];

/** The services whose image a change to `files` affects. Unknown paths affect every service. */
export function affectedServices(
  files: readonly string[],
  packages: readonly WorkspacePackage[],
  services: readonly string[] = Object.keys(SERVICE_PACKAGES),
): Set<string> {
  // Each service's package and everything it reaches through workspace dependencies.
  const closure = new Map(services.map((service) => [service, closureOf(service, packages)]));
  const affected = new Set<string>();
  for (const file of files) {
    const copiedInto = services.filter((s) =>
      (SERVICE_EXTRAS[s] ?? []).some((folder) => file.startsWith(`${folder}/`)),
    );
    if (copiedInto.length > 0) {
      for (const service of copiedInto) affected.add(service);
      continue;
    }
    if (NOT_IN_ANY_IMAGE.some((r) => r.test(file))) continue;
    const owner = packages.find((p) => file.startsWith(`${p.dir}/`));
    for (const service of services)
      if (owner === undefined || closure.get(service)?.has(owner.name) === true)
        affected.add(service);
    // A package no service depends on (packages/config: every tsconfig extends it) is shared
    // build configuration, so it rebuilds everything.
    if (owner !== undefined && !services.some((s) => closure.get(s)?.has(owner.name) === true))
      for (const service of services) affected.add(service);
  }
  return affected;
}

/** Each service's package and every workspace package it reaches (dependencies and dev). */
export function closureOf(service: string, packages: readonly WorkspacePackage[]): Set<string> {
  const byName = new Map(packages.map((p) => [p.name, p]));
  const seen = new Set<string>();
  const stack = [SERVICE_PACKAGES[service] ?? ''];
  while (stack.length > 0) {
    const name = stack.pop() ?? '';
    if (seen.has(name)) continue;
    seen.add(name);
    stack.push(...(byName.get(name)?.deps ?? []));
  }
  return seen;
}

/**
 * Folders no image is built from or reads: left out of every upload (LR-10). The Gallery's
 * fixtures answer its panes' calls in tests and in the site's pictures, never in the api.
 */
export const UPLOAD_DROPS: readonly string[] = [
  'docs',
  'tests',
  '.github',
  'packages/gallery/fixtures',
];

/**
 * LR-10: what one service's upload leaves out. `turbo prune` reads every workspace package's
 * package.json, so each stays; the rest of a package the service doesn't reach is emptied.
 * packages/config is kept whole: every tsconfig extends it. Returns the directories to empty.
 */
export function uploadEmpties(service: string, packages: readonly WorkspacePackage[]): string[] {
  const keep = closureOf(service, packages);
  return packages
    .filter((p) => !keep.has(p.name) && p.dir !== 'packages/config')
    .map((p) => p.dir)
    .sort();
}

/**
 * What to do with `path` (repository-relative) inside a package the upload empties: keep the
 * package's own package.json and anything the service's image copies in (SERVICE_EXTRAS), look
 * inside a folder that holds such a thing, remove the rest.
 */
export function uploadFate(
  service: string,
  pkgDir: string,
  path: string,
): 'keep' | 'descend' | 'remove' {
  if (path === `${pkgDir}/package.json`) return 'keep';
  const extras = SERVICE_EXTRAS[service] ?? [];
  if (extras.some((folder) => path === folder || path.startsWith(`${folder}/`))) return 'keep';
  if (extras.some((folder) => folder.startsWith(`${path}/`))) return 'descend';
  return 'remove';
}

/** What this machine knows is live: per service, the commit and deployment of its last deploy. */
export type LiveState = Record<string, { commit: string; deployment: string }>;

export interface PlanInput {
  services: readonly string[];
  /** Each service's current successful deployment on Railway (null: never deployed). */
  live: Record<string, string | null>;
  state: LiveState;
  /** Files changed between a commit and HEAD; undefined when the commit isn't an ancestor. */
  changedSince: (commit: string) => readonly string[] | undefined;
  packages: readonly WorkspacePackage[];
  /** `--all`: deploy every service. */
  all: boolean;
}

export interface Plan {
  deploy: string[];
  /** Skipped services and the commit they are already at. */
  unchanged: { service: string; commit: string }[];
  /** Why each deployed service is deployed. */
  reasons: Record<string, string>;
}

export function planDeploy(input: PlanInput): Plan {
  const plan: Plan = { deploy: [], unchanged: [], reasons: {} };
  const changed = new Map<string, Set<string> | undefined>();
  for (const service of input.services) {
    const known = input.state[service];
    const live = input.live[service] ?? null;
    let reason: string | undefined;
    if (input.all) reason = '--all';
    else if (live === null) reason = 'never deployed';
    else if (known?.deployment !== live) reason = 'live deployment not recorded by deploy:prod';
    else {
      if (!changed.has(known.commit)) {
        const files = input.changedSince(known.commit);
        changed.set(
          known.commit,
          files === undefined ? undefined : affectedServices(files, input.packages),
        );
      }
      const affected = changed.get(known.commit);
      if (affected === undefined)
        reason = `${known.commit.slice(0, 12)} is not an ancestor of HEAD`;
      else if (affected.has(service)) reason = `changed since ${known.commit.slice(0, 12)}`;
      else plan.unchanged.push({ service, commit: known.commit });
    }
    if (reason !== undefined) {
      plan.deploy.push(service);
      plan.reasons[service] = reason;
    }
  }
  return plan;
}

/**
 * The waves that have something to deploy, each holding only the planned services. One at a time
 * (`--one-at-a-time`), each service is its own wave, in the same order: for a connection too slow
 * to upload several copies of the repository at once before Railway's upload times out.
 */
export function wavesFor(deploy: readonly string[], oneAtATime = false): string[][] {
  const waves = WAVES.map((w) => w.filter((s) => deploy.includes(s))).filter((w) => w.length > 0);
  return oneAtATime ? waves.flat().map((s) => [s]) : waves;
}
