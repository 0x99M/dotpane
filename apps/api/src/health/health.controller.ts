// GET /healthz (liveness) and /readyz (dependencies), TDD §5.2 / §17. Unauthenticated, outside
// /v1, and /readyz reports only names and ok/fail: no hostnames or error text (TC-HL-002).
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { Public } from '../auth/public.ts';
import { READINESS } from '../tokens.ts';

export type ReadinessChecks = Readonly<Record<string, () => Promise<unknown>>>;

export const READY_TIMEOUT_MS = 2000;

async function probe(check: () => Promise<unknown>): Promise<'ok' | 'fail'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, READY_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([check(), timeout]);
    return result === false ? 'fail' : 'ok';
  } catch {
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

@Public()
@Controller()
export class HealthController {
  readonly #checks: ReadinessChecks;
  constructor(@Inject(READINESS) checks: ReadinessChecks) {
    this.#checks = checks;
  }

  @Get('healthz')
  healthz() {
    return { status: 'ok' as const };
  }

  @Get('readyz')
  async readyz(@Res({ passthrough: true }) reply: FastifyReply) {
    const names = Object.keys(this.#checks);
    const results = await Promise.all(
      names.map((n) => probe(this.#checks[n] ?? (() => Promise.reject(new Error())))),
    );
    const checks = Object.fromEntries(names.map((n, i) => [n, results[i] ?? 'fail']));
    const ok = results.every((r) => r === 'ok');
    void reply.status(ok ? 200 : 503);
    return { status: ok ? ('ok' as const) : ('fail' as const), checks };
  }
}
