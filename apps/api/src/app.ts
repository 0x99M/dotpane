// Builds the Nest + Fastify application from explicit dependencies, so main.ts and the tests wire
// exactly the same app (only the dependencies differ).
import 'reflect-metadata';

import type { DekCache, KeyProvider } from '@dotpane/crypto';
import { type Db, createRepositories } from '@dotpane/db';
import {
  type ArgumentsHost,
  Catch,
  type DynamicModule,
  type ExceptionFilter,
  type LoggerService,
  Module,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { BILLING, MCP } from '@dotpane/shared';

import { AuthController } from './auth/auth.controller.ts';
import { BillingController } from './billing/billing.controller.ts';
import { BillingService } from './billing/billing.service.ts';
import { PaddleClient, type PaddleApi } from './billing/paddle-client.ts';
import { AuthAuditService } from './auth/auth-audit.service.ts';
import { GithubService } from './auth/github/github.service.ts';
import { MagicLinkService } from './auth/magic-link/magic-link.service.ts';
import { AuthGuard } from './auth/session/auth.guard.ts';
import { SessionService } from './auth/session/session.service.ts';
import { CanvasesController } from './canvases/canvases.controller.ts';
import { CanvasesService } from './canvases/canvases.service.ts';
import { type Clock, systemClock } from './clock.ts';
import type { Config } from './config/env.ts';
import { HealthController, type ReadinessChecks } from './health/health.controller.ts';
import { clientIp } from './http/client-ip.ts';
import { EgressClient } from './egress/egress-client.ts';
import { GalleryController } from './gallery/gallery.controller.ts';
import { GalleryService } from './gallery/gallery.service.ts';
import { csrfAllowed, mcpRequestAllowed } from './http/csrf.ts';
import { ProxyController } from './proxy/proxy.controller.ts';
import { InvitesController } from './referrals/invites.controller.ts';
import { InvitesService } from './referrals/invites.service.ts';
import { UsageController } from './usage/usage.controller.ts';
import { UsageService } from './usage/usage.service.ts';
import { GoogleTokenService } from './proxy/google-token.ts';
import { ProxyService } from './proxy/proxy.service.ts';
import { AppError, toProblem } from './http/problem.ts';
import './http/request-context.ts';
import { requestId } from './http/request-id.ts';
import { InstancesController } from './instances/instances.controller.ts';
import { InstancesService } from './instances/instances.service.ts';
import type { Mailer } from './mail/mailer.ts';
import { AccountService } from './me/account.service.ts';
import { MeController } from './me/me.controller.ts';
import { PanesController } from './panes/panes.controller.ts';
import { PanesService } from './panes/panes.service.ts';
import { AccessTokensController } from './mcp/access-tokens.controller.ts';
import { AccessTokensService } from './mcp/access-tokens.service.ts';
import { McpController } from './mcp/mcp.controller.ts';
import {
  MarketController,
  MarketPublicController,
  StudioController,
} from './market/market.controller.ts';
import { WallController, WallPublicController } from './wall/wall.controller.ts';
import { WallGalleryService } from './wall/wall-gallery.ts';
import { WallService } from './wall/wall.service.ts';
import { DeskController } from './desk/desk.controller.ts';
import { DeskService } from './desk/desk.service.ts';
import { MarketService } from './market/market.service.ts';
import { CanvasSharesController, SharesPublicController } from './shares/shares.controller.ts';
import { SharesService } from './shares/shares.service.ts';
import { PeopleSharingService } from './shares/people.service.ts';
import {
  CanvasPeopleController,
  GroupsController,
  JoinLinkController,
  SharedWithMeController,
} from './shares/sharing.controller.ts';
import { ViewerService } from './shares/viewer.service.ts';
import { AlertsController } from './alerts/alerts.controller.ts';
import { AlertsService } from './alerts/alerts.service.ts';
import { StoreClient, type StoreVerifier } from './market/stores.ts';
import { StudioService } from './market/studio.service.ts';
import { OAuthPublicController, OAuthUserController } from './mcp/oauth.controller.ts';
import { OAuthService } from './mcp/oauth.service.ts';
import { RateLimiter } from './ratelimit/rate-limiter.ts';
import { DataKeyService } from './secrets/data-keys.service.ts';
import { SecretsController } from './secrets/secrets.controller.ts';
import { SecretsService } from './secrets/secrets.service.ts';
import { StorageController } from './storage/storage.controller.ts';
import { StorageService } from './storage/storage.service.ts';
import {
  CLOCK,
  CONFIG,
  DB,
  DEK_CACHE,
  EGRESS_CLIENT,
  KEY_PROVIDER,
  LOGGER,
  MAILER,
  PADDLE,
  STORES,
  RATE_LIMITER,
  READINESS,
  REDIS,
  REPOS,
} from './tokens.ts';

export interface AppDeps {
  config: Config;
  db: Db;
  redis: Redis;
  mailer: Mailer;
  clock: Clock;
  logger: Logger;
  keyProvider: KeyProvider;
  dekCache: DekCache;
  readiness: ReadinessChecks;
  /** Paddle's API; built from the config when absent. Tests pass a fake. */
  paddle?: PaddleApi;
  /** The stores' license checks (FR-15.6); tests pass a fake. */
  stores?: StoreVerifier;
}

export interface RouteEntry {
  method: string;
  url: string;
}

export interface ApiApp {
  app: NestFastifyApplication;
  fastify: FastifyInstance;
  /** Every route registered with Fastify (TC-AU-023/025 enumerate it). */
  routes: readonly RouteEntry[];
  magicLinks: MagicLinkService;
  close(): Promise<void>;
}

const PROBLEM_TYPE = 'application/problem+json';

/** The matched route, not the raw URL, so no other path can borrow the exception. */
const isPaddleWebhook = (request: FastifyRequest) =>
  request.method === 'POST' && request.routeOptions.url === BILLING.webhookPath;
/** The MCP route, by its matched route (FR-14, SEC-13's second exception). */
const isMcp = (request: FastifyRequest) => request.routeOptions.url === MCP.path;
/**
 * OAuth's public POSTs (FR-14.6, SEC-13's third exception): MCP clients call them from their own
 * servers, without a session; they never read the cookie, and authenticate by code, PKCE
 * verifier or refresh token instead (SEC-25). Matched by route, not by URL text.
 */
const OAUTH_PUBLIC_POSTS = new Set(['/v1/oauth/register', '/v1/oauth/token', '/v1/oauth/revoke']);
const isOAuthPublic = (request: FastifyRequest) =>
  request.method === 'POST' && OAUTH_PUBLIC_POSTS.has(request.routeOptions.url ?? '');

function sendProblem(error: unknown, request: FastifyRequest, reply: FastifyReply, logger: Logger) {
  const problem = toProblem(error, request.id);
  if (problem.unexpected) logger.error({ err: error, reqId: request.id }, 'unhandled error');
  return reply
    .status(problem.status)
    .headers({ ...problem.headers, 'content-type': PROBLEM_TYPE })
    .send(JSON.stringify(problem.body));
}

@Catch()
class ProblemFilter implements ExceptionFilter {
  readonly #logger: Logger;
  constructor(logger: Logger) {
    this.#logger = logger;
  }
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    void sendProblem(
      error,
      http.getRequest<FastifyRequest>(),
      http.getResponse<FastifyReply>(),
      this.#logger,
    );
  }
}

/** Nest's own messages go to pino; route-mapping chatter is debug. */
class NestPinoLogger implements LoggerService {
  readonly #logger: Logger;
  constructor(logger: Logger) {
    this.#logger = logger.child({ component: 'nest' });
  }
  log(message: unknown) {
    this.#logger.debug(String(message));
  }
  error(message: unknown) {
    this.#logger.error(String(message));
  }
  warn(message: unknown) {
    this.#logger.warn(String(message));
  }
  debug(message: unknown) {
    this.#logger.debug(String(message));
  }
  verbose(message: unknown) {
    this.#logger.trace(String(message));
  }
}

@Module({})
class AppModule {}

function appModule(deps: AppDeps): DynamicModule {
  return {
    module: AppModule,
    controllers: [
      HealthController,
      AuthController,
      MeController,
      CanvasesController,
      PanesController,
      GalleryController,
      InstancesController,
      StorageController,
      SecretsController,
      ProxyController,
      UsageController,
      InvitesController,
      BillingController,
      AccessTokensController,
      McpController,
      OAuthPublicController,
      OAuthUserController,
      MarketPublicController,
      WallPublicController,
      WallController,
      MarketController,
      CanvasSharesController,
      SharesPublicController,
      GroupsController,
      CanvasPeopleController,
      SharedWithMeController,
      JoinLinkController,
      AlertsController,
      StudioController,
      DeskController,
    ],
    providers: [
      { provide: CONFIG, useValue: deps.config },
      { provide: DB, useValue: deps.db },
      { provide: REDIS, useValue: deps.redis },
      { provide: MAILER, useValue: deps.mailer },
      { provide: CLOCK, useValue: deps.clock },
      { provide: LOGGER, useValue: deps.logger },
      { provide: KEY_PROVIDER, useValue: deps.keyProvider },
      { provide: DEK_CACHE, useValue: deps.dekCache },
      { provide: READINESS, useValue: deps.readiness },
      { provide: RATE_LIMITER, useValue: new RateLimiter(deps.redis, deps.clock) },
      { provide: REPOS, useValue: createRepositories(deps.db) },
      {
        provide: PADDLE,
        useValue:
          deps.paddle ??
          (deps.config.billing === undefined ? null : new PaddleClient(deps.config.billing)),
      },
      {
        provide: EGRESS_CLIENT,
        useValue: new EgressClient({
          url: deps.config.egressUrl,
          secret: deps.config.egressSecret,
          // The signature timestamp is checked against egress's own clock (TDD §9.2), so it is
          // wall-clock time even when tests drive the api's clock.
          clock: systemClock,
          logger: deps.logger,
        }),
      },
      SessionService,
      MagicLinkService,
      GithubService,
      AuthAuditService,
      AccountService,
      CanvasesService,
      PanesService,
      GalleryService,
      InstancesService,
      StorageService,
      DataKeyService,
      SecretsService,
      GoogleTokenService,
      ProxyService,
      UsageService,
      InvitesService,
      BillingService,
      MarketService,
      WallService,
      WallGalleryService,
      DeskService,
      SharesService,
      PeopleSharingService,
      ViewerService,
      AlertsService,
      StudioService,
      { provide: STORES, useValue: deps.stores ?? new StoreClient() },
      AccessTokensService,
      OAuthService,
      { provide: APP_GUARD, useClass: AuthGuard },
    ],
  };
}

export async function createApp(deps: AppDeps): Promise<ApiApp> {
  const adapter = new FastifyAdapter({
    loggerInstance: deps.logger,
    requestIdHeader: false,
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
      requestId(req.headers['x-request-id']),
    trustProxy: false,
    // 2 MiB: a 256 KB draft can grow several-fold through JSON escaping (FR-04.9).
    bodyLimit: 2 * 1024 * 1024,
    // Fastify's default (100) is shorter than a storage key (128 characters, FR-09.1), which may
    // arrive percent-encoded at up to 9 characters per UTF-16 unit. Keys are length-checked after
    // decoding by StorageKeyPipe.
    maxParamLength: 2048,
  });
  const fastify: FastifyInstance = adapter.getInstance();
  const routes: RouteEntry[] = [];
  fastify.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) routes.push({ method, url: route.url });
  });
  fastify.decorateRequest('clientIp', null);
  // LR-03: an answer that says nothing about caching is never kept (by a browser, a proxy or a
  // CDN): most hold one user's data. Routes that may be kept set their own Cache-Control.
  fastify.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    return payload;
  });
  fastify.addHook('onRequest', async (request, reply) => {
    request.clientIp = clientIp(
      request.socket.remoteAddress,
      request.headers['x-forwarded-for'],
      deps.config.trustedProxyHops,
    );
    void reply.header('x-request-id', request.id);
    // SEC-13: before body parsing, auth and the handler, for every path. Two exceptions:
    // Paddle's webhook, which authenticates with a signature over the raw body (OQ-83), and the
    // MCP route, which authenticates with a bearer token and refuses web pages (SEC-23).
    if (isOAuthPublic(request)) return undefined;
    if (isMcp(request)) {
      if (!mcpRequestAllowed(request.method, request.headers))
        return sendProblem(
          new AppError(403, 'CSRF_REJECTED', 'MCP requests are not accepted from web pages.'),
          request,
          reply,
          deps.logger,
        );
      return undefined;
    }
    if (
      !isPaddleWebhook(request) &&
      !csrfAllowed(request.method, request.headers, deps.config.appOrigin)
    )
      return sendProblem(
        new AppError(403, 'CSRF_REJECTED', 'Cross-site request rejected.'),
        request,
        reply,
        deps.logger,
      );
    return undefined;
  });
  // OAuth's token and revocation requests are form-encoded (RFC 6749 §4.1.3): Nest's Fastify
  // adapter already parses that type. Every other route is CSRF-checked for JSON before parsing.
  fastify.setErrorHandler((error, request, reply) =>
    sendProblem(error, request, reply, deps.logger),
  );

  const app = await NestFactory.create<NestFastifyApplication>(appModule(deps), adapter, {
    logger: new NestPinoLogger(deps.logger),
    bodyParser: true,
    // The Paddle webhook signature covers the exact bytes Paddle sent (OQ-83).
    rawBody: true,
  });
  app.useGlobalFilters(new ProblemFilter(deps.logger));
  await app.init();
  await fastify.ready();
  const magicLinks = app.get(MagicLinkService);
  return {
    app,
    fastify,
    routes,
    magicLinks,
    close: async () => {
      await magicLinks.settled();
      await app.close();
    },
  };
}
