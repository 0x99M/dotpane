// Runs gitleaks (TC-STA-002, SEC-20) with a pinned, checksum-verified binary, so local `pnpm verify`
// and CI run the exact same scanner. Scans the git history and the working tree.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { join } from 'node:path';

const VERSION = '8.30.1';
const SHA256: Record<string, string> = {
  linux_x64: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  linux_arm64: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  darwin_x64: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  darwin_arm64: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
};

const target = `${platform()}_${arch()}`;
const expected = SHA256[target];
if (expected === undefined) {
  console.error(`gitleaks: unsupported platform ${target}`);
  process.exit(1);
}

/**
 * Fetches with retries: GitHub's release CDN sometimes answers 5xx for minutes. The checksum
 * below still decides whether the bytes are used.
 */
async function download(url: string, attempts = 6, delayMs = 20_000): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      failure = `HTTP ${String(res.status)}`;
      if (res.status < 500 && res.status !== 429)
        throw new Error(`gitleaks download failed: ${failure}`);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('gitleaks download failed')) throw e;
      failure = e instanceof Error ? e.message : String(e);
    }
    if (attempt >= attempts) throw new Error(`gitleaks download failed: ${failure}`);
    console.log(`gitleaks: download failed (${failure}); retrying in ${String(delayMs / 1000)} s`);
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

const dir = join('.cache', 'tools', `gitleaks-${VERSION}`);
const bin = join(dir, 'gitleaks');
if (!existsSync(bin)) {
  mkdirSync(dir, { recursive: true });
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_${target}.tar.gz`;
  console.log(`gitleaks: downloading ${url}`);
  const archive = await download(url);
  const actual = createHash('sha256').update(archive).digest('hex');
  if (actual !== expected) throw new Error(`gitleaks checksum mismatch: ${actual} != ${expected}`);
  const tarball = join(dir, 'gitleaks.tar.gz');
  writeFileSync(tarball, archive);
  const untar = spawnSync('tar', ['-xzf', tarball, '-C', dir, 'gitleaks'], { stdio: 'inherit' });
  if (untar.status !== 0) process.exit(untar.status ?? 1);
}

readFileSync('.gitleaks.toml'); // fail early if the config is missing
const common = ['--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1'];
const hasHistory =
  spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' }).status === 0;
const runs = [hasHistory ? ['git', ...common, '.'] : null, ['dir', ...common, '.']].filter(
  (r) => r !== null,
);
for (const args of runs) {
  const { status } = spawnSync(bin, args, { stdio: 'inherit' });
  if (status !== 0) {
    console.error(
      `gitleaks ${args[0] ?? ''} found leaks (or failed). Never allowlist a real secret.`,
    );
    process.exit(status ?? 1);
  }
}
console.log(`gitleaks ${VERSION}: no leaks (${runs.map((r) => r[0]).join(' + ')})`);
