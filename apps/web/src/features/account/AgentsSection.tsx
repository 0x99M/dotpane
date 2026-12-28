'use client';
// Settings → AI agents (FR-14.2, FR-14.5, FR-14.6; OQ-116, screen 18;
// `revamp/SettingsSections.dc.html`), on Max. "Connect an agent" comes first: pick the agent,
// copy one line, and it opens Dotpane in the browser to ask for the user's yes; "Use an access
// token instead" is for an agent that can't sign in (a token is shown once, right after it is
// made). Then everything connected in one list, apps and tokens alike, each with what it may do,
// when it was used and when it ends, and Disconnect or Revoke (on any plan). Then what agents
// did, in plain sentences.
import { hasMaxFeatures, MCP } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';

import Link from 'next/link';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate, timeAgo } from '../../lib/format.ts';
import { useMe } from '../../lib/hooks.ts';

const TOKENS = ['access-tokens'] as const;
const GRANTS = ['oauth-grants'] as const;
const ACTIVITY = ['mcp-activity'] as const;

/** The MCP server's address, as agents reach it through this app's origin. */
export const mcpUrl = (origin: string) => `${origin}/api${MCP.path}`;

export function connectCommands(origin: string, token: string) {
  const url = mcpUrl(origin);
  return {
    claudeCode: `claude mcp add --transport http dotpane ${url} --header "Authorization: Bearer ${token}"`,
    json: JSON.stringify(
      {
        mcpServers: {
          dotpane: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
        },
      },
      null,
      2,
    ),
  };
}

function Copy({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
          },
          () => undefined,
        );
      }}
    >
      {done ? 'Copied' : label}
    </Button>
  );
}

function NewTokenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'build' | 'read'>('build');
  const [days, setDays] = useState<30 | 90>(30);
  const create = useMutation({
    mutationFn: () =>
      api.call(endpoints.createAccessToken, {
        body: { name: name.trim(), scope, expiresInDays: days },
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: TOKENS }),
        client.invalidateQueries({ queryKey: ACTIVITY }),
      ]);
    },
  });
  const close = () => {
    onClose();
    setName('');
    setScope('build');
    setDays(30);
    create.reset();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() !== '') create.mutate();
  };
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const made = create.data;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={made === undefined ? 'New access token' : 'Connect your agent'}
      ruled
      {...(made === undefined
        ? {
            description:
              'An agent with this token can see your canvases, panes and the names of your keys, and (if it can build) add canvases and panes. It never sees a key’s value.',
          }
        : {})}
    >
      {made === undefined ? (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Input
            label="Name"
            value={name}
            maxLength={MCP.maxNameLength}
            required
            autoFocus
            placeholder="Claude Code on my laptop"
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <Select
            label="Access"
            value={scope}
            options={[
              { value: 'build', label: 'Read and build' },
              { value: 'read', label: 'Read only' },
            ]}
            onValueChange={(value) => {
              setScope(value === 'read' ? 'read' : 'build');
            }}
          />
          <Select
            label="Expires after"
            value={String(days)}
            options={MCP.expiryDays.map((d) => ({ value: String(d), label: `${String(d)} days` }))}
            onValueChange={(value) => {
              setDays(value === '90' ? 90 : 30);
            }}
          />
          {create.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(create.error)}
            </p>
          )}
          <DialogBar>
            <span className="flex-1" />
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Create token
            </Button>
          </DialogBar>
        </form>
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <p className="font-semibold">Copy the token now. It won’t be shown again.</p>
          <div className="flex items-center gap-2">
            <code
              aria-label="Access token"
              className="min-w-0 flex-1 truncate rounded-row bg-surface-muted px-3 py-2 font-mono text-xs"
            >
              {made.token}
            </code>
            <Copy label="Copy token" text={made.token} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="font-semibold">Server address</span>
            <code className="rounded-row bg-surface-muted px-3 py-2 font-mono text-xs break-all">
              {mcpUrl(origin)}
            </code>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2 font-semibold">
              Claude Code
              <Copy label="Copy command" text={connectCommands(origin, made.token).claudeCode} />
            </span>
            <code className="rounded-row bg-surface-muted px-3 py-2 font-mono text-xs break-all">
              {connectCommands(origin, '<token>').claudeCode}
            </code>
          </div>
          <p className="text-muted">
            Other agents (Cursor, VS Code and other clients that take a header): add an HTTP MCP
            server with this address and the header{' '}
            <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>.
          </p>
          <DialogBar>
            <span className="flex-1" />
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </DialogBar>
        </div>
      )}
    </Dialog>
  );
}

function RevokeDialog({
  token,
  onClose,
}: {
  token: { id: string; name: string } | undefined;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string) => api.call(endpoints.revokeAccessToken, { params: { id } }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: TOKENS }),
        client.invalidateQueries({ queryKey: ACTIVITY }),
      ]);
      onClose();
    },
  });
  return (
    <Dialog
      open={token !== undefined}
      onOpenChange={(next) => {
        if (!next) {
          revoke.reset();
          onClose();
        }
      }}
      title={`Revoke ${token?.name ?? ''}?`}
      ruled
      description="Agents using it stop working at once. This can't be undone."
    >
      <div className="flex flex-col gap-4">
        {revoke.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(revoke.error)}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            loading={revoke.isPending}
            onClick={() => {
              if (token !== undefined) revoke.mutate(token.id);
            }}
          >
            Revoke token
          </Button>
        </DialogBar>
      </div>
    </Dialog>
  );
}

const CARD = 'rounded-card bg-surface shadow-card';

/** How to connect each agent by signing in (FR-14.6): one thing to copy, and what happens next. */
export function connectSteps(origin: string) {
  const url = mcpUrl(origin);
  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      copy: `claude mcp add --transport http dotpane ${url}`,
      label: 'Copy command',
      then: 'Run it in your terminal. Claude Code opens Dotpane in your browser and asks you to allow it.',
    },
    {
      id: 'claude',
      name: 'Claude',
      copy: url,
      label: 'Copy address',
      then: 'In Claude, open Settings, then Connectors, add a custom connector and paste this address. Claude opens Dotpane and asks you to allow it.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      copy: JSON.stringify({ mcpServers: { dotpane: { url } } }, null, 2),
      label: 'Copy settings',
      then: 'Put this in ~/.cursor/mcp.json. Cursor opens Dotpane in your browser and asks you to allow it.',
    },
    {
      id: 'other',
      name: 'Another agent',
      copy: url,
      label: 'Copy address',
      then: 'Add it as an HTTP MCP server. An agent that can sign in opens Dotpane and asks you to allow it; for one that can’t, use an access token.',
    },
  ] as const;
}

const CAN = { build: 'Can read and build', read: 'Can only read' } as const;

/** "used 2 hours ago", "never used". */
const usedText = (at: string | null) => (at === null ? 'never used' : `used ${timeAgo(at)}`);

// What each tool does, as the end of a sentence that starts with who did it.
const DID: Readonly<Record<string, string>> = {
  get_pane_guide: 'read how to write a pane',
  list_pane_templates: 'looked at the pane templates',
  get_pane_template: 'read a pane template',
  list_canvases: 'read your canvases',
  get_canvas: 'read a canvas',
  list_panes: 'read your panes',
  get_pane: 'read a pane',
  list_gallery: 'searched the Gallery',
  list_secrets: 'read the names of your keys',
  check_pane: 'checked a pane’s files',
  create_canvas: 'made a canvas',
  create_pane: 'made a pane',
  update_pane: 'changed a pane',
  add_pane_to_canvas: 'put a pane on a canvas',
  set_pane_settings: 'changed a placed pane’s settings',
  use_gallery_pane: 'added a Gallery pane',
};
const TRIED: Readonly<Record<string, string>> = {
  create_canvas: 'make a canvas',
  create_pane: 'make a pane',
  update_pane: 'change a pane',
  add_pane_to_canvas: 'put a pane on a canvas',
  set_pane_settings: 'change a placed pane’s settings',
  use_gallery_pane: 'add a Gallery pane',
};

/** One line of "What agents did": "Claude Code made a pane", "You revoked the token “x”". */
export function didText(a: {
  action: string;
  tool: string | null;
  ok: boolean | null;
  tokenName: string | null;
}): string {
  const name = a.tokenName ?? 'An agent';
  if (a.action === 'token.create') return `You made the token “${name}”`;
  if (a.action === 'token.revoke') return `You revoked the token “${name}”`;
  if (a.action === 'oauth.grant') return `You connected ${name}`;
  if (a.action === 'oauth.revoke') return `You disconnected ${name}`;
  const tool = a.tool ?? '';
  if (a.ok === false)
    return `${name} tried to ${TRIED[tool] ?? `use ${tool === '' ? 'a tool' : tool}`}, and it didn’t work`;
  return `${name} ${DID[tool] ?? `used ${tool === '' ? 'a tool' : tool}`}`;
}

function Activity() {
  const activity = useQuery({ queryKey: ACTIVITY, queryFn: () => api.call(endpoints.mcpActivity) });
  if (activity.isPending) return <Skeleton className="h-16" />;
  if (activity.isError) return null;
  if (activity.data.length === 0)
    return (
      <p className="text-sm text-muted">Nothing yet. What a connected agent does shows here.</p>
    );
  return (
    <ul aria-label="What agents did" className="flex max-h-80 flex-col overflow-y-auto text-sm">
      {activity.data.map((a, i) => (
        <li
          key={i}
          className="flex justify-between gap-3 border-t border-border py-2 first:border-t-0"
        >
          <span className={cx('min-w-0', a.ok === false && 'text-danger')}>{didText(a)}</span>
          <span className="shrink-0 text-xs whitespace-nowrap text-muted">
            {timeAgo(a.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface Ending {
  kind: 'app' | 'token';
  id: string;
  name: string;
}

export function AgentsSection() {
  const client = useQueryClient();
  const me = useMe();
  const tokens = useQuery({
    queryKey: TOKENS,
    queryFn: () => api.call(endpoints.listAccessTokens),
  });
  const grants = useQuery({ queryKey: GRANTS, queryFn: () => api.call(endpoints.listOAuthGrants) });
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState<Ending>();
  const [agent, setAgent] = useState<string>('claude-code');
  const onMax = me.data !== undefined && hasMaxFeatures(me.data.plan);
  const disconnect = useMutation({
    mutationFn: (id: string) => api.call(endpoints.disconnectOAuthGrant, { params: { id } }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: GRANTS }),
        client.invalidateQueries({ queryKey: ACTIVITY }),
      ]);
      setEnding(undefined);
    },
  });
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const steps = connectSteps(origin);
  const chosen = steps.find((s) => s.id === agent) ?? steps[0];

  if (tokens.isPending || me.isPending) return <Skeleton className="h-40" />;
  if (tokens.isError)
    return (
      <ErrorState
        message={errorMessage(tokens.error)}
        onRetry={() => {
          void tokens.refetch();
        }}
      />
    );
  const connected = [
    ...(grants.data ?? []).map((g) => ({
      kind: 'app' as const,
      id: g.id,
      name: g.clientName,
      title: g.clientName,
      scope: g.scope,
      lastUsedAt: g.lastUsedAt,
      expiresAt: g.expiresAt,
    })),
    ...tokens.data.map((t) => ({
      kind: 'token' as const,
      id: t.id,
      name: t.name,
      title: `Token “${t.name}”`,
      scope: t.scope,
      lastUsedAt: t.lastUsedAt,
      expiresAt: t.expiresAt,
    })),
  ];
  return (
    <div className="flex w-full max-w-3xl flex-col gap-4">
      <section
        aria-labelledby="agents-connect"
        className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}
      >
        <h2 id="agents-connect" className="text-base font-extrabold">
          Connect an agent
        </h2>
        <p className="text-sm text-muted">
          Let Claude, Cursor and other AI agents build canvases and panes for you. They never see
          the values of your keys.
        </p>
        {!onMax ? (
          <p className="text-sm">
            Connecting agents is on the Max plan.{' '}
            <Link
              href="/account/plan"
              className="font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
            >
              See the plans
            </Link>
          </p>
        ) : (
          <>
            <div role="group" aria-label="Agent" className="flex flex-wrap gap-1.5">
              {steps.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={chosen.id === s.id}
                  className={cx(
                    'h-10 rounded-pill px-3.5 text-[13px] font-bold md:h-9',
                    chosen.id === s.id
                      ? 'bg-text text-on-dark'
                      : 'bg-surface-muted hover:bg-border',
                  )}
                  onClick={() => {
                    setAgent(s.id);
                  }}
                >
                  {s.name}
                </button>
              ))}
            </div>
            <div className="flex items-start gap-2">
              <code
                aria-label={`For ${chosen.name}`}
                className="min-w-0 flex-1 rounded-row bg-surface-muted px-3 py-2.5 font-mono text-xs break-all whitespace-pre-wrap"
              >
                {chosen.copy}
              </code>
              <Copy key={chosen.id} label="Copy" text={chosen.copy} />
            </div>
            <p className="text-[13px] text-muted">{chosen.then}</p>
            <button
              type="button"
              className="self-start text-sm font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
              onClick={() => {
                setCreating(true);
              }}
            >
              Use an access token instead
            </button>
          </>
        )}
      </section>

      <section
        aria-labelledby="agents-connected"
        className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}
      >
        <h2 id="agents-connected" className="text-base font-extrabold">
          Connected
        </h2>
        {connected.length === 0 ? (
          <p className="text-sm text-muted">Nothing is connected.</p>
        ) : (
          <ul aria-label="Connected">
            {connected.map((c) => (
              <li
                key={`${c.kind}-${c.id}`}
                className="flex flex-wrap items-center gap-3 border-t border-border py-3 first:border-t-0"
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-pill bg-surface-muted text-sm font-extrabold"
                >
                  {c.kind === 'token' ? 'T' : c.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-bold">{c.title}</span>
                  <span className="text-xs text-muted">
                    {CAN[c.scope]} · {usedText(c.lastUsedAt)} · ends {formatDate(c.expiresAt)}
                  </span>
                </span>
                <Button
                  size="sm"
                  aria-label={`${c.kind === 'app' ? 'Disconnect' : 'Revoke'} ${c.name}`}
                  onClick={() => {
                    setEnding({ kind: c.kind, id: c.id, name: c.name });
                  }}
                >
                  {c.kind === 'app' ? 'Disconnect' : 'Revoke'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {onMax && (
        <section aria-labelledby="agents-did" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
          <h2 id="agents-did" className="text-base font-extrabold">
            What agents did
          </h2>
          <Activity />
        </section>
      )}

      <NewTokenDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
      />
      <RevokeDialog
        token={ending?.kind === 'token' ? ending : undefined}
        onClose={() => {
          setEnding(undefined);
        }}
      />
      <Dialog
        open={ending?.kind === 'app'}
        onOpenChange={(next) => {
          if (!next) {
            disconnect.reset();
            setEnding(undefined);
          }
        }}
        title={`Disconnect ${ending?.name ?? ''}?`}
        ruled
        description="It stops working at once. You can connect it again from the app."
      >
        <div className="flex flex-col gap-4">
          {disconnect.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(disconnect.error)}
            </p>
          )}
          <DialogBar>
            <span className="flex-1" />
            <Button
              onClick={() => {
                setEnding(undefined);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={disconnect.isPending}
              onClick={() => {
                if (ending !== undefined) disconnect.mutate(ending.id);
              }}
            >
              Disconnect
            </Button>
          </DialogBar>
        </div>
      </Dialog>
    </div>
  );
}
