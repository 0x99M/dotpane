// Path parameters. A malformed id is reported exactly like a missing or foreign one (404), so the
// response never says more than "not found" (SEC-11, TC-IDOR-003).
import { STORAGE } from '@dotpane/shared';
import { createParamDecorator, type ExecutionContext, type PipeTransform } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import type { User } from '@dotpane/db';

import { AppError } from './problem.ts';
import type { AuthContext } from './request-context.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const notFound = () => new AppError(404, 'NOT_FOUND');

/** A resource id: a UUID, lowercased; anything else is 404. */
export class IdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || !UUID_RE.test(value)) throw notFound();
    return value.toLowerCase();
  }
}

/** A version number: a positive integer without leading zeros; anything else is 404. */
export class VersionNumberPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    if (typeof value !== 'string' || !/^[1-9][0-9]{0,8}$/.test(value)) throw notFound();
    return Number(value);
  }
}

/** A storage key (FR-09.1): 1–128 characters after URL decoding, no NUL, not `.` or `..` (LR-57). */
export class StorageKeyPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (
      typeof value !== 'string' ||
      value.length < 1 ||
      value.length > STORAGE.maxKeyLength ||
      value.includes('\u0000') ||
      value === '.' ||
      value === '..'
    )
      throw new AppError(400, 'VALIDATION_FAILED', 'Invalid storage key.', {
        errors: [
          { path: 'key', message: `must be 1 to ${String(STORAGE.maxKeyLength)} characters` },
        ],
      });
    return value;
  }
}

/** The signed-in user (AuthGuard has run: every non-public route has one). */
export function currentUser(request: FastifyRequest): User {
  const auth: AuthContext | undefined = request.auth;
  if (auth === undefined) throw new AppError(401, 'UNAUTHENTICATED');
  return auth.user;
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  currentUser(ctx.switchToHttp().getRequest<FastifyRequest>()),
);
