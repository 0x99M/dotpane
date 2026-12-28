# Dotpane

A dotted grid canvas for small HTML, CSS and JS components called **panes**. Each pane runs in a sandboxed frame and can
call an API through Dotpane's proxy, which adds the user's key on the server. The pane never sees the key.

**The hosted app closed on 28 December 2026.** This repository is its source code, as it ran in production from 14
November 2026. The site at [dotpane.com](https://dotpane.com) stays, with the docs, the blog and pictures of the Gallery.
The code is no longer maintained: no fixes, no security updates, no support.

## What is in it

```
browser ──► web (Next.js) ──► api (NestJS) ──► egress (Fastify) ──► the API a pane calls
   │                            │
   │                            ├── Postgres, Redis
   │                            └── Infisical KMS (wraps each user's data key)
   └──► usercontent (Fastify): the pane runtime, on its own domain
```

| Path | What lives there |
| --- | --- |
| `apps/web` | The app: canvases, the pane editor, keys, sharing, billing pages |
| `apps/api` | Sign-in, canvases, panes, keys, the proxy, the MCP server, Paddle webhooks |
| `apps/egress` | The only service that makes outbound requests, isolated from everything else |
| `apps/usercontent` | Serves the frame a pane runs in, from a separate domain |
| `apps/jobs` | Daily cleanup and usage totals |
| `apps/site` | dotpane.com (Astro, static) |
| `packages/sdk` | The `dash` SDK that runs inside a pane |
| `packages/frame-host` | The page's side of the frame: messages, limits, snapshots |
| `packages/net-guard` | SSRF protection: URL, hostname and IP checks |
| `packages/crypto` | AES-256-GCM envelope encryption with a pluggable key provider |
| `packages/db` | Drizzle schema, migrations and repositories |
| `packages/gallery` | 400+ ready-made panes, each with a larger version |

## Run it on your machine

You need Node 24, pnpm (through Corepack) and Docker.

```bash
corepack enable
pnpm install
pnpm e2e:up      # builds every service and starts them, one image at a time
```

Open https://localhost:3443 and accept the local certificate. Sign in as `demo@e2e.dotpane.test`: the sign-in email
arrives in Mailpit at http://127.0.0.1:8025. `pnpm e2e:down` stops everything and deletes its data.

This is the stack the tests run on, so its egress service reaches only the test server in `tooling/mock-upstream`, not
the internet. To run the services on their own, give each one the variables in its `.env.example` (they read the
environment and load no file). The passwords and keys in `docker-compose.yml` are throwaway values for a local machine:
make your own before you put any of this on a server.

## Where to start reading

- [`docs/TDD.md`](docs/TDD.md): the technical design. Section 11 lists the security rules (`SEC-*`), each with a test.
- [`docs/TEST-PLAN.md`](docs/TEST-PLAN.md): every test case and what it covers.
- [`docs/PRD.md`](docs/PRD.md): what the product did.
- [`CLAUDE.md`](CLAUDE.md): the rules the code was written under. Most of it was written with Claude Code.

## Licence, names and data

The code is under the [MIT licence](LICENSE). The Dotpane, Clipmer, Shadowkit, ShadowWidget and 0x99M names and logos are
not part of it.

Service names in the Gallery belong to their owners, and Dotpane is not affiliated with them. The fixtures in
`packages/gallery/fixtures` are sample answers for tests and pictures. Some are trimmed from public APIs and belong to
their sources.
