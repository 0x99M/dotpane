// deploy.yml's Railway steps (TEST-PLAN §5.4). Environment: RAILWAY_TOKEN (the environment's
// project token), RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID.
//   node scripts/railway.ts record <service,service,…> <file.json>   before a deploy
//   node scripts/railway.ts wait <service> <since ISO time>          after `railway up`
//   node scripts/railway.ts rollback <file.json>                     when production smoke fails
import { readFileSync, writeFileSync } from 'node:fs';

import {
  recordDeployments,
  rollback,
  serviceIds,
  type Target,
  waitForDeployment,
} from './lib/railway.ts';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    console.error(`railway: ${name} is required`);
    process.exit(2);
  }
  return value;
}

const target: Target = {
  token: env('RAILWAY_TOKEN'),
  projectId: env('RAILWAY_PROJECT_ID'),
  environmentId: env('RAILWAY_ENVIRONMENT_ID'),
};
const [command, a, b] = process.argv.slice(2);

try {
  switch (command) {
    case 'record': {
      if (a === undefined || b === undefined) throw new Error('record <services> <file>');
      const ids = await serviceIds(fetch, target, a.split(','));
      const deployments = await recordDeployments(fetch, target, ids);
      writeFileSync(
        b,
        `${JSON.stringify({ ...target, token: undefined, deployments }, null, 2)}\n`,
      );
      console.log(`railway: recorded ${Object.keys(deployments).join(', ')}`);
      break;
    }
    case 'wait': {
      if (a === undefined || b === undefined) throw new Error('wait <service> <since>');
      const ids = await serviceIds(fetch, target, [a]);
      const id = await waitForDeployment(fetch, target, ids[a] ?? '', {
        since: new Date(b),
        timeoutMs: 15 * 60_000,
        pollMs: 10_000,
      });
      console.log(`railway: ${a} deployed (${id})`);
      break;
    }
    case 'rollback': {
      if (a === undefined) throw new Error('rollback <file>');
      const { deployments } = JSON.parse(readFileSync(a, 'utf8')) as {
        deployments: Record<string, string | null>;
      };
      const since = new Date();
      const done = await rollback(fetch, target, deployments);
      const ids = await serviceIds(fetch, target, done);
      for (const name of done)
        await waitForDeployment(fetch, target, ids[name] ?? '', {
          since,
          timeoutMs: 15 * 60_000,
          pollMs: 10_000,
        });
      console.log(`railway: rolled back ${done.join(', ') || 'nothing'}`);
      break;
    }
    default:
      throw new Error('usage: record | wait | rollback');
  }
} catch (e) {
  console.error(`railway: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
