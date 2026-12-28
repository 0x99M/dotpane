// usercontent (TDD §2.1, §6.2): serves exactly two files, from memory, under the current build id
// (and the build before it, OQ-106):
//   GET /runtime/v1/{buildId}/frame.html
//   GET /runtime/v1/{buildId}/sdk.js
// plus Chart.js at a fixed address for the Chart template (LR-13: a frame for someone else's code
// can't load it from the CDN), and /healthz. No cookies, no database, no filesystem access per request (TC-HDR-003).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { RuntimeAssets } from '@dotpane/sdk';
import { CHART_JS_PATH, RUNTIME_HEADER_RULES } from '@dotpane/shared';
import Fastify, { type FastifyReply } from 'fastify';
import type { Logger } from 'pino';

import type { UsercontentConfig } from './config.ts';
import {
  ancestorsFrom,
  connectHosts,
  OTHER_HEADERS,
  picturesFrom,
  runtimeHeaders,
} from './headers.ts';
import type { PreviousRuntime } from './previous-runtime.ts';

export interface BuildUsercontentOptions {
  config: UsercontentConfig;
  logger: Logger;
  assets: RuntimeAssets;
  /** The build production served before this one, for web and tabs that still name it. */
  previous?: PreviousRuntime | undefined;
}

type Served = Pick<RuntimeAssets, 'buildId' | 'frameHtml' | 'sdkJs'> & { rules: number };

// The package's exports don't name the UMD file; it sits beside its CommonJS entry, in dist/.
const chartJs = (): string =>
  readFileSync(
    join(dirname(createRequire(import.meta.url).resolve('chart.js')), 'chart.umd.min.js'),
    'utf8',
  );

/** The query parameters frame.html understands (SEC-27, SEC-32, OQ-147); sdk.js takes none. */
const FRAME_QUERY: readonly string[] = ['net', 'pic', 'in'];

const FILES = {
  'frame.html': { type: 'text/html; charset=utf-8', body: (a: Served) => a.frameHtml },
  'sdk.js': { type: 'text/javascript; charset=utf-8', body: (a: Served) => a.sdkJs },
} as const;

export function buildUsercontent(options: BuildUsercontentOptions) {
  const { config, assets } = options;
  const builds = new Map<string, Served>([
    [assets.buildId, { ...assets, rules: RUNTIME_HEADER_RULES }],
  ]);
  if (options.previous !== undefined && !builds.has(options.previous.buildId))
    builds.set(options.previous.buildId, options.previous);
  const app = Fastify({
    loggerInstance: options.logger,
    // A malformed path is refused without echoing it.
    frameworkErrors: (_err, _req, reply: FastifyReply) => {
      void reply.code(400).headers(OTHER_HEADERS).send();
    },
    bodyLimit: 1024,
    trustProxy: false,
  });
  const chart = chartJs();

  // Static only: anything but GET/HEAD is refused before a body is read.
  app.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD')
      await reply.code(405).headers(OTHER_HEADERS).header('allow', 'GET, HEAD').send();
  });

  app.get<{
    Params: { buildId: string; file: string };
    Querystring: { net?: unknown; pic?: unknown; in?: unknown };
  }>('/runtime/v1/:buildId/:file', (req, reply) => {
    const { buildId, file: name } = req.params;
    const file = Object.hasOwn(FILES, name) ? FILES[name as keyof typeof FILES] : undefined;
    const build = builds.get(buildId);
    if (build === undefined || file === undefined)
      return reply.code(404).headers(OTHER_HEADERS).send();
    // SEC-27: frame.html may name the pane's declared hosts; sdk.js never needs any.
    // SEC-32: and may ask for pictures from those hosts only.
    const frame = name === 'frame.html';
    // LR-55: any other query parameter is refused, so a future rule can't meet an address an
    // older server already answered (and the browser kept for a year).
    const allowed = frame ? FRAME_QUERY : [];
    if (Object.keys(req.query).some((k) => !allowed.includes(k)))
      return reply.code(400).headers(OTHER_HEADERS).send();
    const connect = frame ? connectHosts(req.query.net) : [];
    const pictures = frame ? picturesFrom(req.query.pic) : 'any';
    if (connect === undefined || pictures === undefined)
      return reply.code(400).headers(OTHER_HEADERS).send();
    // OQ-147: a frame of the public canvas may ask to run under the public site as well. Where
    // no site is configured the address is refused, not answered with the app alone: an answer
    // is kept for a year, and would outlive the day the site is named.
    const above = frame
      ? ancestorsFrom(req.query.in, { connect, pictures, rules: build.rules }, config.siteOrigin)
      : 'app';
    if (above === undefined) return reply.code(400).headers(OTHER_HEADERS).send();
    // LR-55: each build keeps the header rules it was first served under.
    const headersFor = runtimeHeaders(
      config.appOrigin,
      config.usercontentOrigin,
      connect,
      pictures,
      build.rules,
      above === 'site' ? config.siteOrigin : undefined,
    );
    return reply.headers(headersFor).type(file.type).send(file.body(build));
  });

  app.get(CHART_JS_PATH, (req, reply) => {
    if (Object.keys(req.query as object).length > 0)
      return reply.code(400).headers(OTHER_HEADERS).send();
    return reply
      .headers(runtimeHeaders(config.appOrigin, config.usercontentOrigin))
      .type('text/javascript; charset=utf-8')
      .send(chart);
  });

  app.get('/healthz', (_req, reply) => reply.headers(OTHER_HEADERS).type('text/plain').send('ok'));

  app.setNotFoundHandler((_req, reply) => reply.code(404).headers(OTHER_HEADERS).send());
  app.setErrorHandler((_err, _req, reply) => reply.code(500).headers(OTHER_HEADERS).send());
  return app;
}

export type UsercontentApp = ReturnType<typeof buildUsercontent>;
