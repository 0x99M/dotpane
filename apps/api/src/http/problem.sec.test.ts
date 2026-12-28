// TC-OBS-004 (SEC-03): problem+json responses never echo a secret, whatever error class carries
// it: validation failures (values and keys), Nest and Fastify errors, KMS outages, unexpected
// errors. Every api error goes through toProblem, so this covers every route's error path.
import { KmsUnavailableError } from '@dotpane/crypto';
import { RepositoryConflict } from '@dotpane/db';
import { CreateSecretRequestSchema } from '@dotpane/shared';
import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { toProblem } from './problem.ts';
import { ZodPipe } from './zod-pipe.ts';

const TS = 'dp_test_secret_value_7f3a9c2e';

/** Every string a client could see: status line aside, the whole body and the headers. */
const visible = (e: unknown) => {
  const p = toProblem(e, 'req-1');
  return JSON.stringify({ body: p.body, headers: p.headers });
};

describe('TC-OBS-004 problem responses never echo secrets (SEC-03)', () => {
  it('validation failures with the secret in values and in keys', () => {
    const pipe = new ZodPipe(CreateSecretRequestSchema);
    const inputs: unknown[] = [
      { name: TS, value: TS, allowedHosts: ['example.com'] },
      { name: 'TOKEN', value: TS, allowedHosts: [TS] },
      { name: 'TOKEN', value: TS, allowedHosts: ['example.com'], [TS]: TS },
      { name: 'TOKEN', value: `${TS}${'x'.repeat(20_000)}`, allowedHosts: ['example.com'] },
      { name: 'TOKEN', value: { [TS]: TS }, allowedHosts: ['example.com'] },
      `${TS}\u0000`,
      { name: 'TOKEN', value: `${TS}\u0000`, allowedHosts: ['example.com'] },
    ];
    for (const input of inputs) {
      let thrown: unknown;
      try {
        pipe.transform(input);
      } catch (e) {
        thrown = e;
      }
      expect(thrown, JSON.stringify(input).slice(0, 80)).toBeDefined();
      expect(visible(thrown)).not.toContain(TS);
    }
  });

  it('Nest, Fastify, KMS, repository and unexpected errors carrying the secret', () => {
    const errors: unknown[] = [
      new BadRequestException(TS),
      new NotFoundException(TS),
      new HttpException({ message: TS, value: TS }, 422),
      new HttpException(TS, 500),
      Object.assign(new Error(TS), { statusCode: 400, code: 'FST_ERR_CTP_INVALID_TYPE' }),
      Object.assign(new Error(TS), { statusCode: 413, code: 'FST_ERR_CTP_BODY_TOO_LARGE' }),
      new KmsUnavailableError(TS),
      new RepositoryConflict('limit_reached'),
      new Error(TS),
      Object.assign(new TypeError(`cannot read ${TS}`), { detail: TS, value: TS }),
      TS,
      { message: TS },
    ];
    for (const e of errors) expect(visible(e), String(e)).not.toContain(TS);
  });
});
