# mock-upstream test image (compose only; never deployed). Build context: repo root.
FROM node:24.22.2-trixie-slim@sha256:0820eaa85e07d0490446dd01d14707e17e6108a36988cf374899cd057eb3812d
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && mkdir -p /tls && chown node:node /tls
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --prod --filter @dotpane/mock-upstream...
USER node
ENV NODE_ENV=test MOCK_PORT=443 MOCK_TLS_DIR=/tls
EXPOSE 443
CMD ["node", "tooling/mock-upstream/src/main.ts"]
