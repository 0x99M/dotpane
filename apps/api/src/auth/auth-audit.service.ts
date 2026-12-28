import { authRepository, type Db } from '@dotpane/db';
import { Inject, Injectable } from '@nestjs/common';

import { DB } from '../tokens.ts';

@Injectable()
export class AuthAuditService {
  readonly #db: Db;
  constructor(@Inject(DB) db: Db) {
    this.#db = db;
  }
  logout(userId: string, ip: string | null): Promise<void> {
    return authRepository(this.#db).audit.record({ userId, action: 'logout', ip });
  }
}
