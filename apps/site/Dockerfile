# site image (docs/SITE.md §5). Build context: the repo root (`railway up` uploads it).
#   docker build -f apps/site/Dockerfile .
# The build stage makes the static pages with Astro in `coming-soon` mode (SITE_MODE), with
# Paddle on /checkout when the eight PADDLE_* build arguments are set (none is a secret; Railway
# passes service variables to the ARGs of the same name, so a change needs a new build). The
# image that runs holds only that output and the server, which uses Node's built-ins alone
# (src/server/static.ts), so it has no node_modules, no database, Redis or API variables.

ARG NODE_IMAGE=node:24.22.2-trixie-slim@sha256:0820eaa85e07d0490446dd01d14707e17e6108a36988cf374899cd057eb3812d

FROM ${NODE_IMAGE} AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 TURBO_TELEMETRY_DISABLED=1 ASTRO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.10 prune @dotpane/site --docker

FROM base AS build
ARG SITE_MODE=coming-soon
ARG PADDLE_ENV
ARG PADDLE_CLIENT_TOKEN
ARG PADDLE_PRICE_MONTHLY
ARG PADDLE_PRICE_YEARLY
ARG PADDLE_PRICE_MAX_MONTHLY
ARG PADDLE_PRICE_MAX_YEARLY
ARG PADDLE_PRICE_ULTRA_MONTHLY
ARG PADDLE_PRICE_ULTRA_YEARLY
COPY --from=prune /app/out/json/ .
COPY .npmrc ./
RUN pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ .
RUN SITE_MODE=${SITE_MODE} pnpm --filter @dotpane/site build \
  && SITE_MODE=${SITE_MODE} pnpm --filter @dotpane/site check:metadata

FROM ${NODE_IMAGE}
WORKDIR /srv
COPY --from=build /app/apps/site/package.json ./package.json
COPY --from=build /app/apps/site/scripts/serve.ts ./scripts/serve.ts
COPY --from=build /app/apps/site/src/server/static.ts ./src/server/static.ts
COPY --from=build /app/apps/site/dist ./dist
USER node
ENV NODE_ENV=production PORT=4330 LISTEN_HOST=0.0.0.0
EXPOSE 4330
CMD ["node", "scripts/serve.ts", "dist"]
