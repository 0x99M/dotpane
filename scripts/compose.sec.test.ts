// TC-HDR-006 (SEC-18): the api is never published. In the compose stack it has no host port and
// web reaches it by its private name; on Railway it has no domain or TCP proxy, which TC-SMK-006
// checks on every deploy (there is no Railway config file in the repo, OQ-75). Also SEC-10/OQ-74:
// egress sits only on the internal network.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Service {
  ports?: unknown[];
  networks?: string[] | Record<string, unknown>;
  environment?: Record<string, string>;
}
interface Compose {
  services: Record<string, Service>;
  networks?: Record<string, { internal?: boolean }>;
}

const compose = parse(
  readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8'),
) as Compose;
const networksOf = (s: Service | undefined) =>
  s?.networks === undefined
    ? ['default']
    : Array.isArray(s.networks)
      ? s.networks
      : Object.keys(s.networks);

describe('TC-HDR-006 the api is not publicly reachable (SEC-18)', () => {
  it('compose: no published port, private networks only, and web rewrites to the private name', () => {
    const api = compose.services['api'];
    expect(api).toBeDefined();
    expect(api?.ports ?? []).toEqual([]);
    for (const net of networksOf(api))
      expect(['default', 'egress-net'], `api network ${net}`).toContain(net);
    expect(compose.services['web']?.environment?.['API_INTERNAL_URL']).toBe('http://api:4000');
    // Only web knows the api's private address.
    const pointing = Object.entries(compose.services)
      .filter(([, service]) =>
        Object.values(service.environment ?? {}).some((v) => v.includes('//api:4000')),
      )
      .map(([name]) => name);
    expect(pointing).toEqual(['web']);
  });

  it('compose: egress is only on the internal egress network, with no published port', () => {
    const egress = compose.services['egress'];
    expect(networksOf(egress)).toEqual(['egress-net']);
    expect(egress?.ports ?? []).toEqual([]);
    expect(compose.networks?.['egress-net']?.internal).toBe(true);
  });
});
