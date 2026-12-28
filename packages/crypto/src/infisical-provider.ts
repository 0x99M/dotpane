// InfisicalKeyProvider (TDD §10.2): wraps/unwraps data keys with Infisical KMS using a machine
// identity (Universal Auth). Never logs or echoes the client secret, tokens or key material.
import { CryptoError } from './errors.ts';
import type { KeyProvider } from './key-provider.ts';

/** Infisical is unreachable, failing or the breaker is open → api returns KMS_UNAVAILABLE. */
export class KmsUnavailableError extends CryptoError {
  readonly code = 'KMS_UNAVAILABLE';
  constructor(reason: string) {
    super(reason);
    this.name = 'KmsUnavailableError';
  }
}

export interface InfisicalKeyProviderOptions {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  /** INFISICAL_KMS_KEY_ID: the key new DEKs are wrapped with. */
  keyId: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  timeoutMs?: number;
  retries?: number;
  breakerThreshold?: number;
  breakerOpenMs?: number;
  /** Refresh the access token this long before it expires. */
  tokenRefreshMarginMs?: number;
}

type BreakerState = 'closed' | 'open' | 'half-open';

interface Attempt {
  status: number;
  json: unknown;
}

const sleepReal = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export class InfisicalKeyProvider implements KeyProvider {
  readonly keyId: string;
  readonly #o: Required<Omit<InfisicalKeyProviderOptions, 'keyId'>>;
  #token: { value: string; expiresAt: number } | undefined;
  #login: Promise<string> | undefined;
  #failures = 0;
  #openUntil = 0;

  constructor(options: InfisicalKeyProviderOptions) {
    this.keyId = options.keyId;
    this.#o = {
      baseUrl: options.baseUrl.replace(/\/+$/, ''),
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
      now: options.now ?? Date.now,
      sleep: options.sleep ?? sleepReal,
      random: options.random ?? Math.random,
      timeoutMs: options.timeoutMs ?? 3000,
      retries: options.retries ?? 2,
      breakerThreshold: options.breakerThreshold ?? 5,
      breakerOpenMs: options.breakerOpenMs ?? 10_000,
      tokenRefreshMarginMs: options.tokenRefreshMarginMs ?? 60_000,
    };
  }

  /** For tests and /readyz diagnostics. */
  get breaker(): { state: BreakerState; failures: number } {
    const state: BreakerState =
      this.#failures < this.#o.breakerThreshold
        ? 'closed'
        : this.#o.now() < this.#openUntil
          ? 'open'
          : 'half-open';
    return { state, failures: this.#failures };
  }

  async wrap(plaintext: Buffer): Promise<string> {
    const json = await this.#kms(`/api/v1/kms/keys/${encodeURIComponent(this.keyId)}/encrypt`, {
      plaintext: plaintext.toString('base64'),
    });
    const ciphertext = (json as { ciphertext?: unknown }).ciphertext;
    if (typeof ciphertext !== 'string' || ciphertext === '')
      throw new CryptoError('kms returned no ciphertext');
    return ciphertext;
  }

  async unwrap(wrapped: string, keyId: string): Promise<Buffer> {
    // Infisical answers a tampered/truncated ciphertext with HTTP 500, exactly like an outage.
    // Without this check one corrupted wrapped key could open the breaker for every user.
    const json = await this.#kms(
      `/api/v1/kms/keys/${encodeURIComponent(keyId)}/decrypt`,
      { ciphertext: wrapped },
      () => this.#canary(),
    );
    const plaintext = (json as { plaintext?: unknown }).plaintext;
    if (typeof plaintext !== 'string') throw new CryptoError('kms returned no plaintext');
    return Buffer.from(plaintext, 'base64');
  }

  /** True when a token can be obtained. Does not touch the breaker. */
  async health(): Promise<boolean> {
    try {
      await this.#accessToken();
      return true;
    } catch {
      return false;
    }
  }

  // --- internals -----------------------------------------------------------------------------

  /** True when a fresh wrap/unwrap round trip works, i.e. the KMS itself is healthy. */
  async #canary(): Promise<boolean> {
    try {
      const probe = Buffer.from(
        Array.from({ length: 32 }, () => Math.floor(this.#o.random() * 256)),
      );
      const ct = (await this.#kms(`/api/v1/kms/keys/${encodeURIComponent(this.keyId)}/encrypt`, {
        plaintext: probe.toString('base64'),
      })) as { ciphertext?: unknown };
      if (typeof ct.ciphertext !== 'string') return false;
      const pt = (await this.#kms(`/api/v1/kms/keys/${encodeURIComponent(this.keyId)}/decrypt`, {
        ciphertext: ct.ciphertext,
      })) as { plaintext?: unknown };
      return typeof pt.plaintext === 'string' && Buffer.from(pt.plaintext, 'base64').equals(probe);
    } catch {
      return false;
    }
  }

  /**
   * @param isKmsHealthy asked when every attempt failed with an HTTP 5xx: if the KMS is otherwise
   * healthy, the input was at fault, so this is a CryptoError and the breaker is not touched.
   */
  async #kms(path: string, body: unknown, isKmsHealthy?: () => Promise<boolean>): Promise<unknown> {
    if (this.breaker.state === 'open') throw new KmsUnavailableError('circuit open');
    let lastReason = 'unknown';
    let only5xx = true;
    for (let attempt = 0; attempt <= this.#o.retries; attempt += 1) {
      if (attempt > 0) await this.#o.sleep(this.#backoff(attempt));
      try {
        let res = await this.#send(path, body, await this.#accessToken());
        if (res.status === 401) {
          // Token revoked or expired early: log in again once, within this attempt.
          this.#token = undefined;
          res = await this.#send(path, body, await this.#accessToken());
        }
        if (res.status >= 200 && res.status < 300) {
          this.#failures = 0;
          return res.json;
        }
        if (res.status >= 500 || res.status === 429) {
          lastReason = `kms http ${res.status}`;
          only5xx &&= res.status >= 500;
          continue;
        }
        // 4xx: the request itself was rejected (e.g. tampered ciphertext, unknown key). Not an
        // outage: no retry, and the breaker is not affected.
        throw new CryptoError(`kms rejected the request (http ${res.status})`);
      } catch (e) {
        if (e instanceof CryptoError && !(e instanceof KmsUnavailableError)) throw e;
        lastReason = e instanceof KmsUnavailableError ? e.reason : 'kms network error or timeout';
        only5xx = false;
      }
    }
    if (only5xx && isKmsHealthy !== undefined && (await isKmsHealthy())) {
      throw new CryptoError(
        'kms could not process this input (healthy KMS returned 5xx: tampered or corrupt data)',
      );
    }
    this.#recordFailure();
    throw new KmsUnavailableError(lastReason);
  }

  #recordFailure(): void {
    this.#failures += 1;
    if (this.#failures >= this.#o.breakerThreshold)
      this.#openUntil = this.#o.now() + this.#o.breakerOpenMs;
  }

  /** Exponential backoff with full jitter: 100 ms × 2^(n-1) × [0.5, 1.5). */
  #backoff(attempt: number): number {
    return Math.round(100 * 2 ** (attempt - 1) * (0.5 + this.#o.random()));
  }

  async #accessToken(): Promise<string> {
    const cached = this.#token;
    if (cached !== undefined && this.#o.now() < cached.expiresAt - this.#o.tokenRefreshMarginMs)
      return cached.value;
    this.#login ??= this.#doLogin().finally(() => {
      this.#login = undefined;
    });
    return this.#login;
  }

  async #doLogin(): Promise<string> {
    const res = await this.#send(
      '/api/v1/auth/universal-auth/login',
      { clientId: this.#o.clientId, clientSecret: this.#o.clientSecret },
      undefined,
    );
    const json = res.json as { accessToken?: unknown; expiresIn?: unknown };
    if (
      res.status !== 200 ||
      typeof json.accessToken !== 'string' ||
      typeof json.expiresIn !== 'number'
    ) {
      throw new KmsUnavailableError(`kms login failed (http ${res.status})`);
    }
    this.#token = { value: json.accessToken, expiresAt: this.#o.now() + json.expiresIn * 1000 };
    return json.accessToken;
  }

  async #send(path: string, body: unknown, token: string | undefined): Promise<Attempt> {
    let res: Response;
    try {
      res = await this.#o.fetch(`${this.#o.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#o.timeoutMs),
      });
    } catch {
      throw new KmsUnavailableError('kms network error or timeout');
    }
    let json: unknown = {};
    try {
      json = await res.json();
    } catch {
      // non-JSON body (e.g. a proxy error page)
    }
    return { status: res.status, json };
  }
}
