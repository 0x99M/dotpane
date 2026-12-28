// The MCP endpoint (FR-14.3): POST /v1/mcp, reached as https://<app>/api/v1/mcp through web's
// rewrite (SEC-18). AuthGuard has already checked the bearer token, the Max plan and the call
// limits (SEC-21); the onRequest hook has refused any request from a web page (SEC-23).
import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { BearerAuth } from '../auth/public.ts';
import { CanvasesService } from '../canvases/canvases.service.ts';
import type { Config } from '../config/env.ts';
import { GalleryService } from '../gallery/gallery.service.ts';
import { InstancesService } from '../instances/instances.service.ts';
import type { Logger } from 'pino';
import { PanesService } from '../panes/panes.service.ts';
import { SecretsService } from '../secrets/secrets.service.ts';
import { CONFIG, LOGGER, REPOS } from '../tokens.ts';
import type { Repositories } from '@dotpane/db';
import { AccessTokensService } from './access-tokens.service.ts';
import { handleMcp } from './mcp-protocol.ts';

@Controller('v1/mcp')
@BearerAuth()
export class McpController {
  readonly #config: Config;
  readonly #logger: Logger;
  readonly #repos: Repositories;
  readonly #tokens: AccessTokensService;
  readonly #canvases: CanvasesService;
  readonly #panes: PanesService;
  readonly #instances: InstancesService;
  readonly #gallery: GalleryService;
  readonly #secrets: SecretsService;

  constructor(
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
    @Inject(REPOS) repos: Repositories,
    @Inject(AccessTokensService) tokens: AccessTokensService,
    @Inject(CanvasesService) canvases: CanvasesService,
    @Inject(PanesService) panes: PanesService,
    @Inject(InstancesService) instances: InstancesService,
    @Inject(GalleryService) gallery: GalleryService,
    @Inject(SecretsService) secrets: SecretsService,
  ) {
    this.#config = config;
    this.#logger = logger;
    this.#repos = repos;
    this.#tokens = tokens;
    this.#canvases = canvases;
    this.#panes = panes;
    this.#instances = instances;
    this.#gallery = gallery;
    this.#secrets = secrets;
  }

  @Post()
  async post(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: unknown,
  ): Promise<void> {
    const auth = request.mcpAuth;
    if (auth === undefined) throw new Error('MCP route reached without bearer authentication');
    const header = request.headers['mcp-protocol-version'];
    let result;
    try {
      result = await handleMcp(body, typeof header === 'string' ? header : undefined, {
        scope: auth.token.scope,
        requestId: request.id,
        tools: {
          user: auth.user,
          appOrigin: this.#config.appOrigin,
          canvases: this.#canvases,
          panes: this.#panes,
          instances: this.#instances,
          gallery: this.#gallery,
          secrets: this.#secrets,
          repos: this.#repos,
        },
        recordCall: (tool, ok) => this.#tokens.recordCall(auth, tool, ok, request.clientIp),
      });
    } catch (err) {
      this.#logger.error({ err, reqId: request.id }, 'mcp call failed');
      const id = typeof body === 'object' && body !== null && 'id' in body ? body.id : null;
      result = {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: typeof id === 'string' || typeof id === 'number' ? id : null,
          error: { code: -32603, message: 'Internal error.' },
        },
      };
    }
    void reply.header('cache-control', 'no-store');
    if (result.body === null) {
      void reply.status(result.status).send();
      return;
    }
    void reply
      .status(result.status)
      .header('content-type', 'application/json')
      .send(JSON.stringify(result.body));
  }

  /** No server-sent event stream (stateless server): 405, as the transport allows. */
  @Get()
  get(@Res() reply: FastifyReply): void {
    void reply.status(405).header('allow', 'POST').send();
  }
}
