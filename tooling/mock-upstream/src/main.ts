// Container entry point. Generates (or reuses) the test PKI in MOCK_TLS_DIR so other
// containers can trust ca.pem, then serves HTTPS on MOCK_PORT (443 in compose, OQ-15).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createMockUpstream } from './server.ts';
import { generateTestPki } from './tls.ts';

const port = Number(process.env['MOCK_PORT'] ?? 443);
const host = process.env['MOCK_HOST'] ?? '0.0.0.0';
const tlsDir = process.env['MOCK_TLS_DIR'] ?? '/tls';

mkdirSync(tlsDir, { recursive: true });
const files = {
  ca: join(tlsDir, 'ca.pem'),
  cert: join(tlsDir, 'cert.pem'),
  key: join(tlsDir, 'key.pem'),
};
if (!existsSync(files.ca) || !existsSync(files.cert) || !existsSync(files.key)) {
  const pki = await generateTestPki();
  writeFileSync(files.ca, pki.caCertPem);
  writeFileSync(files.cert, pki.certPem);
  writeFileSync(files.key, pki.keyPem, { mode: 0o600 });
}

const app = createMockUpstream({
  tls: { key: readFileSync(files.key, 'utf8'), cert: readFileSync(files.cert, 'utf8') },
  logger: true,
});
await app.listen({ port, host });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
