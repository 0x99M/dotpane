// Google service-account tokens (FR-07.10, OQ-142, SEC-34). Google's private APIs (Search Console,
// Play Console) take no fixed key: they take a token that lasts an hour, bought with a request
// signed by a service account's key file. The user stores that file as a key; a
// `{{google:SLOT:scope}}` placeholder in a header is filled with such a token.
//
// What SEC-34 holds this code to:
//   - the key file never leaves the api: only a signed request made from it does, and only to
//     Google's own token address, which is fixed here and never read from the file;
//   - a token is asked for a scope on the list in @dotpane/shared, nothing else;
//   - a token is kept in this process's memory only, for less than an hour, and is scrubbed from
//     the answer like the keys themselves (the proxy does that);
//   - nothing here logs the file, the signed request or the token.
import {
  type GoogleServiceAccount,
  parseGoogleServiceAccount,
  signJwtRs256,
} from '@dotpane/crypto';
import { type GoogleScope, googleScopeUrl } from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import * as z from 'zod';

import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import type { EgressClient } from '../egress/egress-client.ts';
import { AppError } from '../http/problem.ts';
import { CLOCK, CONFIG, EGRESS_CLIENT, LOGGER } from '../tokens.ts';

/** Where a signed request is exchanged for a token. Fixed: the key file's own `token_uri` is ignored. */
export const GOOGLE_TOKEN_HOST = 'oauth2.googleapis.com';
export const GOOGLE_TOKEN_URL = `https://${GOOGLE_TOKEN_HOST}/token`;

const GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
/** A signed request is good for this long at Google; the token it buys lasts about as long. */
const ASSERTION_SECONDS = 3600;
/** A token is dropped this long before Google would stop taking it. */
const EXPIRY_MARGIN_SECONDS = 300;
/** A refusal is remembered this long, so a key Google rejects isn't offered again on every call. */
const REFUSAL_SECONDS = 60;
const TOKEN_FETCH_TIMEOUT_MS = 10_000;
const TOKEN_RESPONSE_MAX_BYTES = 64 * 1024;
/** Tokens held at once, across every user: the oldest go first. */
export const GOOGLE_TOKENS_MAX = 5000;

/** RFC 7523: the request for a token, signed with the account's key (RS256). */
export function signAssertion(
  account: GoogleServiceAccount,
  scope: GoogleScope,
  now: Date,
): string {
  const iat = Math.floor(now.getTime() / 1000);
  return signJwtRs256(account, {
    iss: account.clientEmail,
    scope: googleScopeUrl(scope),
    aud: GOOGLE_TOKEN_URL,
    iat,
    exp: iat + ASSERTION_SECONDS,
  });
}

const TokenResponseSchema = z.object({
  // Printable ASCII with no space: safe in a header as it is.
  access_token: z
    .string()
    .min(8)
    .max(4096)
    .regex(/^[\x21-\x7e]+$/u),
  expires_in: z.number().int().positive(),
});
const RefusalSchema = z.object({ error: z.string() });

export interface TokenRequest {
  requestId: string;
  /** The slot, for the message when Google refuses: never the value. */
  slot: string;
  secretId: string;
  /** A key file saved again is another key: its tokens are asked for anew. */
  updatedAt: Date;
  /** The decrypted key file. */
  value: string;
  scope: GoogleScope;
}

type Held = { token: string; until: number } | { refused: string; until: number };

/**
 * What is in hand, each entry until its own time, and never more than `max` of them: when full,
 * the ended ones go, then the oldest.
 */
export class HeldUntil<V extends { until: number }> {
  /** Insertion order is age: the first entry is the oldest. */
  readonly #entries = new Map<string, V>();
  readonly #max: number;
  constructor(max: number) {
    this.#max = max;
  }
  get size(): number {
    return this.#entries.size;
  }
  get(key: string, now: number): V | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.until > now) return entry;
    this.#entries.delete(key);
    return undefined;
  }
  set(key: string, value: V, now: number): void {
    this.#entries.delete(key);
    if (this.#entries.size >= this.#max) {
      for (const [k, v] of this.#entries) if (v.until <= now) this.#entries.delete(k);
      while (this.#entries.size >= this.#max) {
        const oldest = this.#entries.keys().next();
        if (oldest.done === true) break;
        this.#entries.delete(oldest.value);
      }
    }
    this.#entries.set(key, value);
  }
}

/** The key file for `slot` is not one Google gave out. The value is never named. */
const notAKeyFile = (slot: string) =>
  new AppError(400, 'VALIDATION_FAILED', `The key for ${slot} is not a Google key file.`, {
    errors: [
      {
        path: 'request.headers',
        message: `The key for ${slot} is not a Google service account key file (the JSON file Google Cloud gives you).`,
      },
    ],
  });

const refusedBy = (slot: string, reason: string) =>
  new AppError(
    502,
    'PROXY_UPSTREAM_ERROR',
    `Google did not accept the key file for ${slot} (${reason}).`,
  );

@Injectable()
export class GoogleTokenService {
  readonly #egress: EgressClient;
  readonly #clock: Clock;
  readonly #config: Config;
  readonly #logger: Logger;
  readonly #held = new HeldUntil<Held>(GOOGLE_TOKENS_MAX);
  /** A token on its way: every call waiting for the same one is answered by one request. */
  readonly #flights = new Map<string, Promise<string>>();

  constructor(
    @Inject(EGRESS_CLIENT) egress: EgressClient,
    @Inject(CLOCK) clock: Clock,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#egress = egress;
    this.#clock = clock;
    this.#config = config;
    this.#logger = logger;
  }

  /** A token for this key file and scope: the one in hand, or a new one from Google. */
  async tokenFor(request: TokenRequest): Promise<string> {
    const key = `${request.secretId}:${String(request.updatedAt.getTime())}:${request.scope}`;
    const now = this.#clock.now().getTime();
    const held = this.#held.get(key, now);
    if (held !== undefined) {
      if ('token' in held) return held.token;
      throw refusedBy(request.slot, held.refused);
    }
    const flying = this.#flights.get(key);
    if (flying !== undefined) return await flying;
    const flight = this.#fetch(key, request);
    this.#flights.set(key, flight);
    try {
      return await flight;
    } finally {
      this.#flights.delete(key);
    }
  }

  async #fetch(key: string, request: TokenRequest): Promise<string> {
    const account = parseGoogleServiceAccount(request.value);
    if (account === undefined) throw notAKeyFile(request.slot);
    const assertion = signAssertion(account, request.scope, this.#clock.now());
    const form = new URLSearchParams({ grant_type: GRANT, assertion }).toString();
    // Through egress, like every request Dotpane makes for a user, and to Google's address only.
    const answer = await this.#egress.fetch({
      requestId: request.requestId,
      method: 'POST',
      url: GOOGLE_TOKEN_URL,
      headers: [
        ['content-type', 'application/x-www-form-urlencoded'],
        ['accept', 'application/json'],
      ],
      body: Buffer.from(form, 'utf8').toString('base64'),
      allowedHosts: [GOOGLE_TOKEN_HOST],
      timeoutMs: Math.min(this.#config.limits.proxyTimeoutMs, TOKEN_FETCH_TIMEOUT_MS),
      maxResponseBytes: TOKEN_RESPONSE_MAX_BYTES,
    });
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(answer.body, 'base64').toString('utf8'));
    } catch {
      json = undefined;
    }
    const now = this.#clock.now().getTime();
    const granted = answer.status === 200 ? TokenResponseSchema.safeParse(json) : undefined;
    if (granted?.success !== true) {
      // Google's own short reason (`invalid_grant`), and nothing else it said.
      const said = RefusalSchema.safeParse(json);
      const reason =
        said.success && /^[a-z_]{1,40}$/u.test(said.data.error)
          ? said.data.error
          : `status ${String(answer.status)}`;
      this.#logger.warn(
        { requestId: request.requestId, secretId: request.secretId, scope: request.scope, reason },
        'google token refused',
      );
      this.#held.set(key, { refused: reason, until: now + REFUSAL_SECONDS * 1000 }, now);
      throw refusedBy(request.slot, reason);
    }
    const seconds = Math.min(granted.data.expires_in, ASSERTION_SECONDS) - EXPIRY_MARGIN_SECONDS;
    if (seconds > 0)
      this.#held.set(key, { token: granted.data.access_token, until: now + seconds * 1000 }, now);
    this.#logger.debug(
      { requestId: request.requestId, secretId: request.secretId, scope: request.scope },
      'google token fetched',
    );
    return granted.data.access_token;
  }
}
