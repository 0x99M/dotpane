// `pnpm test:kms` (G5): KMS contract tests against a real Infisical (TEST-PLAN §3.4, §6.6).
//
//   pnpm test:kms                 # INFISICAL_URL (default http://localhost:8080, the compose `kms`
//                                 # profile). A fresh instance is bootstrapped; an existing one
//                                 # needs INFISICAL_ADMIN_TOKEN.
//   pnpm test:kms --dev-railway   # the Railway dev Infisical, admin token from
//                                 # ~/.config/dotpane/dev-infisical.json (docs/INFISICAL-SETUP.md)
//
// Each run creates its own KMS project, two hardened keys (one to rotate to) and two `member`
// identities (OQ-58), runs the suite, then deletes them. Secrets go only to a 0600 file under .cache/ that is removed afterwards.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const devRailway = process.argv.includes('--dev-railway');
// Anything else goes to Vitest, e.g. `-- --reporter=json --outputFile=kms.json` (test-report).
const vitestArgs = process.argv.slice(2).filter((a) => a !== '--dev-railway' && a !== '--');
const devFile = join(homedir(), '.config', 'dotpane', 'dev-infisical.json');
const dev = devRailway
  ? (JSON.parse(readFileSync(devFile, 'utf8')) as { base: string; adminIdentityToken: string })
  : undefined;
const base = (dev?.base ?? process.env['INFISICAL_URL'] ?? 'http://localhost:8080').replace(
  /\/+$/,
  '',
);

async function api(
  method: string,
  path: string,
  body: unknown,
  token: string | undefined,
): Promise<Record<string, unknown>> {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof json['message'] === 'string' ? json['message'] : '';
    throw new Error(`${method} ${path} → ${res.status} ${message}`);
  }
  return json;
}

async function waitForInfisical(): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/status`)).ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline)
      throw new Error(`Infisical at ${base} did not become ready in 5 minutes`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function adminToken(): Promise<string> {
  if (dev !== undefined) return dev.adminIdentityToken;
  const fromEnv = process.env['INFISICAL_ADMIN_TOKEN'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  // Fresh instance (CI): bootstrap with a throwaway admin, then close sign-up.
  const boot = await api(
    'POST',
    '/api/v1/admin/bootstrap',
    {
      email: 'admin@dotpane.com',
      password: randomBytes(24).toString('base64url'),
      organization: 'dotpane-kms-test',
    },
    undefined,
  );
  const token = (boot['identity'] as { credentials?: { token?: string } } | undefined)?.credentials
    ?.token;
  if (token === undefined) throw new Error('bootstrap returned no admin identity token');
  await api('PATCH', '/api/v1/admin/config', { allowSignUp: false }, token);
  return token;
}

const created: { projectId?: string; identities: string[] } = { identities: [] };

async function identity(
  token: string,
  orgId: string,
  projectId: string,
  name: string,
  ttl: number,
) {
  const id = (
    (
      await api(
        'POST',
        '/api/v1/identities',
        { name, organizationId: orgId, role: 'no-access' },
        token,
      )
    )['identity'] as { id: string }
  ).id;
  created.identities.push(id);
  const any = [{ ipAddress: '0.0.0.0/0' }, { ipAddress: '::/0' }];
  const ua = (
    await api(
      'POST',
      `/api/v1/auth/universal-auth/identities/${id}`,
      {
        accessTokenTTL: ttl,
        accessTokenMaxTTL: ttl,
        accessTokenTrustedIps: any,
        clientSecretTrustedIps: any,
      },
      token,
    )
  )['identityUniversalAuth'] as { clientId: string };
  const secret = (
    await api(
      'POST',
      `/api/v1/auth/universal-auth/identities/${id}/client-secrets`,
      { description: name },
      token,
    )
  )['clientSecret'] as string;
  await api(
    'POST',
    `/api/v2/workspace/${projectId}/identity-memberships/${id}`,
    { roles: [{ role: 'member', isTemporary: false }] },
    token,
  );
  return { clientId: ua.clientId, clientSecret: secret };
}

const envFile = join('.cache', 'kms-test-env.json');
let status = 1;
let token: string | undefined;
try {
  await waitForInfisical();
  token = await adminToken();
  const run = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const project = (
    await api(
      'POST',
      '/api/v2/workspace',
      { projectName: `dotpane-kms-test-${run}`, type: 'kms' },
      token,
    )
  )['project'] as { id: string; orgId: string };
  created.projectId = project.id;
  const makeKey = async (name: string) =>
    (
      (
        await api(
          'POST',
          '/api/v1/kms/keys',
          {
            projectId: project.id,
            name,
            encryptionAlgorithm: 'aes-256-gcm',
            keyUsage: 'encrypt-decrypt',
            isExportable: false,
          },
          token,
        )
      )['key'] as { id: string }
    ).id;
  const key = { id: await makeKey(`wrap-${run}`) };
  // The key a rotation moves to (TC-CR-020, TDD §10.3).
  const rotatedKeyId = await makeKey(`wrap-rotated-${run}`);
  const apiIdentity = await identity(token, project.orgId, project.id, `kms-test-api-${run}`, 3600);
  const shortTtl = await identity(token, project.orgId, project.id, `kms-test-short-${run}`, 70);

  mkdirSync('.cache', { recursive: true });
  writeFileSync(
    envFile,
    JSON.stringify({ url: base, keyId: key.id, rotatedKeyId, api: apiIdentity, shortTtl }),
    {
      mode: 0o600,
    },
  );
  console.log(`kms-test: fixture ready on ${base} (project dotpane-kms-test-${run})`);

  status =
    spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'kms', ...vitestArgs], {
      stdio: 'inherit',
      env: { ...process.env, DP_KMS_ENV: envFile },
    }).status ?? 1;
} catch (e) {
  console.error(`kms-test: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  rmSync(envFile, { force: true });
  if (token !== undefined) {
    const warn = (e: unknown) => {
      console.warn(`cleanup: ${String(e)}`);
    };
    for (const id of created.identities)
      await api('DELETE', `/api/v1/identities/${id}`, undefined, token).catch(warn);
    if (created.projectId !== undefined)
      await api('DELETE', `/api/v1/workspace/${created.projectId}`, undefined, token).catch(warn);
    console.log('kms-test: fixture removed');
  }
}
process.exit(status);
