# api image (TDD §16.2). Build context: the repo root (`railway up` uploads it).
#   docker build -f apps/api/Dockerfile .
# The same image runs migrations (the Railway pre-deploy command) and the invite and plan CLIs:
#   node packages/db/dist/bin/migrate.js        node apps/api/dist/cli/invite.js add <email>
#                                               node apps/api/dist/cli/plan.js grant <email> pro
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
RUN pnpm dlx turbo@2.11.10 prune @dotpane/api --docker

FROM base AS build
COPY --from=prune /app/out/json/ .
COPY .npmrc ./
RUN pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ .
RUN pnpm turbo run build --filter=@dotpane/api...
# Sources and build output only; production dependencies come from the deps stage.
RUN find . -name node_modules -type d -prune -exec rm -rf {} +

FROM base AS deps
COPY --from=prune /app/out/json/ .
COPY .npmrc ./
RUN pnpm install --frozen-lockfile --prod

FROM base
COPY --from=deps /app /app
COPY --from=build /app /app
USER node
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]
