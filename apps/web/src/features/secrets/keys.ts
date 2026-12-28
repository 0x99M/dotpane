// What the Keys page (OQ-116, screen 14) knows about a key beyond the vault's list: the service
// it is for, read from the hosts it may be sent to, and the panes that use it.
import type { KeyService, SecretSummary } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';

import { api, endpoints } from '../../lib/api/index.ts';

export const secretsKey = ['secrets'] as const;
export const secretUsagesKey = ['secrets', 'usages'] as const;
export const keyServicesKey = ['key-services'] as const;

/** `enabled: false` asks for nothing yet (a dialog that isn't open). */
export function useSecrets(enabled = true) {
  return useQuery({
    queryKey: secretsKey,
    queryFn: () => api.call(endpoints.listSecrets),
    enabled,
  });
}

export function useSecretUsages() {
  return useQuery({ queryKey: secretUsagesKey, queryFn: () => api.call(endpoints.secretUsages) });
}

/** The same for everyone and unchanged while the app runs, so asked for once. */
export function useKeyServices(enabled = true) {
  return useQuery({
    queryKey: keyServicesKey,
    queryFn: () => api.call(endpoints.keyServices),
    staleTime: Infinity,
    enabled,
  });
}

/** A service host as a pane's manifest writes it: exact, or `*.example.com`. */
function hostMatches(pattern: string, host: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : pattern === host;
}

/**
 * The service a key is for: one whose hosts include one of the key's, preferring the service
 * that also names a slot like the key. Undefined for a key of the user's own making.
 */
export function serviceFor(
  secret: Pick<SecretSummary, 'name' | 'allowedHosts'>,
  services: readonly KeyService[],
): KeyService | undefined {
  const byHost = services.filter((s) =>
    s.hosts.some((pattern) => secret.allowedHosts.some((host) => hostMatches(pattern, host))),
  );
  return byHost.find((s) => s.slots.some((slot) => slot.name === secret.name)) ?? byHost[0];
}

/** A service whose panes name a host pattern (Jira's `*.atlassian.net`): the user types theirs. */
export const needsOwnHost = (service: KeyService): boolean =>
  service.hosts.some((h) => h.includes('*'));

/** "api.github.com", "api.a.com and api.b.com", "api.a.com, api.b.com and 2 more". */
export function hostList(hosts: readonly string[]): string {
  if (hosts.length <= 2) return hosts.join(' and ');
  return `${hosts.slice(0, 2).join(', ')} and ${String(hosts.length - 2)} more`;
}

/** A name no key has yet: `GITHUB_TOKEN`, then `GITHUB_TOKEN_2`, `GITHUB_TOKEN_3`. */
export function freeName(wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted;
  for (let n = 2; ; n += 1) {
    const name = `${wanted.slice(0, 61)}_${String(n)}`;
    if (!taken.includes(name)) return name;
  }
}
