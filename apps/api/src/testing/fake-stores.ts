// An in-memory stand-in for the stores' license checks (FR-15.6), recording every call.
import type { StoreAnswer, StoreName, StoreVerifier } from '../market/stores.ts';

/** For tests: answers from a table, `${store}:${productId}:${key}` → answer; else invalid. */
export class FakeStores implements StoreVerifier {
  readonly answers = new Map<string, StoreAnswer>();
  readonly calls: { store: StoreName; productId: string; key: string }[] = [];

  check(store: StoreName, productId: string, key: string): Promise<StoreAnswer> {
    this.calls.push({ store, productId, key });
    return Promise.resolve(this.answers.get(`${store}:${productId}:${key}`) ?? 'invalid');
  }
}
