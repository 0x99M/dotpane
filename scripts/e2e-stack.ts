// The compose e2e stack (TEST-PLAN §6.1, §6.6): `pnpm e2e:up | e2e:down | e2e:logs | e2e:browsers`.
// up: build the images (one at a time: together they took more memory than the owner's laptop
// has to spare, OQ-159), start the dependencies, migrate and seed, start the apps, wait until
// healthy. down: stop and delete everything, volumes included (a fresh stack every time).
// browsers: for hosts Playwright doesn't support (OQ-74), run its browsers from the official
// Ubuntu 24.04 image as a server; then run the suite with
// PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3333/ (the runner stays on the host).
import { spawnSync } from 'node:child_process';

// Same Playwright version as the lockfile (@playwright/test 1.65.0).
const PLAYWRIGHT_IMAGE =
  'mcr.microsoft.com/playwright:v1.65.0-noble@sha256:6e3fb709361521eb27161606e6da6d2674e5e89fa16516cb37d6fdd91372273d';
const BROWSERS_CONTAINER = 'dotpane-pw-server';

function docker(args: string[], check = true): void {
  const result = spawnSync('docker', args, { stdio: 'inherit' });
  if (check && result.status !== 0) {
    console.error(`e2e-stack: docker ${args.join(' ')} failed`);
    process.exit(result.status ?? 1);
  }
}

function compose(...args: string[]): void {
  const result = spawnSync('docker', ['compose', '--profile', 'e2e', ...args], {
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    console.error(`e2e-stack: docker compose ${args.join(' ')} failed`);
    process.exit(result.status ?? 1);
  }
}

/** The services of the e2e stack that are built here, as compose itself reads the file. */
function built(): string[] {
  const result = spawnSync(
    'docker',
    ['compose', '--profile', 'e2e', 'config', '--format', 'json'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    console.error(`e2e-stack: docker compose config failed\n${result.stderr}`);
    process.exit(result.status ?? 1);
  }
  const { services } = JSON.parse(result.stdout) as {
    services: Record<string, { build?: unknown }>;
  };
  return Object.entries(services)
    .filter(([, service]) => service.build !== undefined)
    .map(([name]) => name)
    .sort();
}

const command = process.argv[2];
switch (command) {
  case 'up':
    for (const service of built()) compose('build', service);
    compose(
      'up',
      '--detach',
      '--wait',
      '--wait-timeout',
      '300',
      'postgres',
      'redis',
      'mailpit',
      'mock-upstream',
    );
    compose('run', '--rm', 'migrate');
    compose(
      'up',
      '--detach',
      '--wait',
      '--wait-timeout',
      '300',
      'egress',
      'api',
      'usercontent',
      'web',
      'tls',
    );
    break;
  case 'down':
    compose('down', '--volumes', '--remove-orphans');
    docker(['rm', '--force', BROWSERS_CONTAINER], false);
    break;
  case 'browsers':
    docker(['rm', '--force', BROWSERS_CONTAINER], false);
    docker([
      'run',
      '--detach',
      '--rm',
      '--name',
      BROWSERS_CONTAINER,
      '--network',
      'host',
      '--ipc',
      'host',
      '--init',
      '--volume',
      `${process.cwd()}:/repo:ro`,
      '--workdir',
      '/repo',
      PLAYWRIGHT_IMAGE,
      '/repo/node_modules/.bin/playwright',
      'run-server',
      '--port',
      '3333',
      '--host',
      '127.0.0.1',
    ]);
    console.log(
      'Browsers listening. Run: PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3333/ pnpm test:e2e',
    );
    break;
  case 'logs':
    compose('logs', '--no-color');
    break;
  default:
    console.error('usage: node scripts/e2e-stack.ts up | down | logs | browsers');
    process.exit(2);
}
