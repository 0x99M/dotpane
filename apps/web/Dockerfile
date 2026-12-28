# web image (TDD §16.2). Build context: the repo root (`railway up` uploads it).
#   docker build -f apps/web/Dockerfile .
# NEXT_PUBLIC_DP_TEST=1 only for the E2E stack's image (TEST-PLAN §6.7); deploys keep 0.
# `next start` listens on $PORT (Railway sets it; 3000 by default).
# `turbo prune --docker` cuts the workspace down to this app and its packages, so the install
# layer stays cached until that slice of the lockfile changes. The image is the pruned tree's
# sources and build output over production-only dependencies, run as the non-root `node` user.

ARG NODE_IMAGE=node:24.22.2-trixie-slim@sha256:0820eaa85e07d0490446dd01d14707e17e6108a36988cf374899cd057eb3812d

FROM ${NODE_IMAGE} AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.10 prune @dotpane/web --docker

FROM base AS build
COPY --from=prune /app/out/json/ .
COPY .npmrc ./
RUN pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ .
# The Gallery's pictures, made by the site from the panes' own code (OQ-116, screen 12): the app
# serves the same files from its own origin, at /pane-pictures/<slug>.webp.
COPY --from=prune /app/apps/site/public/gallery/ ./apps/web/public/pane-pictures/
ARG NEXT_PUBLIC_DP_TEST=0
ENV NEXT_PUBLIC_DP_TEST=${NEXT_PUBLIC_DP_TEST}
RUN pnpm turbo run build --filter=@dotpane/web...
# Sources and build output only; production dependencies come from the deps stage.
RUN find . -name node_modules -type d -prune -exec rm -rf {} + && rm -rf apps/web/.next/cache

FROM base AS deps
COPY --from=prune /app/out/json/ .
COPY .npmrc ./
RUN pnpm install --frozen-lockfile --prod

FROM base
COPY --from=deps /app /app
COPY --from=build /app /app
WORKDIR /app/apps/web
USER node
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start"]
