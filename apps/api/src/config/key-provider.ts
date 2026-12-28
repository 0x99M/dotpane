import { InfisicalKeyProvider, type KeyProvider, LocalDevKeyProvider } from '@dotpane/crypto';

import type { Config } from './env.ts';

/** The configured KMS (TDD §10.2). LocalDevKeyProvider refuses production itself (SEC-10). */
export function createKeyProvider(cfg: Config, nodeEnv: string | undefined): KeyProvider {
  return cfg.kms.provider === 'local'
    ? new LocalDevKeyProvider({ kekHex: cfg.kms.kekHex, nodeEnv })
    : new InfisicalKeyProvider({
        baseUrl: cfg.kms.url,
        clientId: cfg.kms.clientId,
        clientSecret: cfg.kms.clientSecret,
        keyId: cfg.kms.keyId,
      });
}
