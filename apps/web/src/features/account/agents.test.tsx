// @vitest-environment happy-dom
// TC-MCP-008: Settings → AI agents (FR-14.2, FR-14.5, FR-14.6; OQ-116, screen 18).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { choose, meBody, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { AgentsSection, connectCommands, connectSteps, didText, mcpUrl } from './AgentsSection.tsx';

setupDom();

const T1 = '01930000-0000-7000-8000-0000000000c1';
// Built at run time so no token-shaped string is committed (gitleaks).
const TOKEN = `dp_mcp_${'Q'.repeat(43)}`;
const summary = {
  id: T1,
  name: 'Claude Code',
  prefix: TOKEN.slice(0, 12),
  scope: 'build',
  createdAt: '2026-11-16T09:00:00.000Z',
  expiresAt: '2026-12-16T09:00:00.000Z',
  lastUsedAt: null,
};
const billing = (plan: 'none' | 'pro' | 'max') => ({
  // The plan the app goes by is /me's (FR-12.7); no subscription is Free.
  'GET /api/v1/me': { status: 200, body: meBody({ plan: plan === 'none' ? 'free' : plan }) },
  'GET /api/v1/billing': {
    status: 200,
    body: {
      available: true,
      plan,
      subscription:
        plan === 'none'
          ? null
          : {
              status: 'active',
              plan,
              period: 'month',
              currentPeriodEndsAt: '2026-12-16T00:00:00.000Z',
              cancelsAt: null,
            },
    },
  },
});

describe('TC-MCP-008 Settings → AI agents', () => {
  it('without Max: says so, offers no new token, but lists old tokens so they can be revoked', async () => {
    stubApi({ ...billing('pro'), 'GET /api/v1/tokens': { status: 200, body: [summary] } });
    renderApp(<AgentsSection />);
    expect(await screen.findByText(/Connecting agents is on the Max plan\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    // Nothing to connect with: no agent to pick, no token to make.
    expect(screen.queryByRole('group', { name: 'Agent' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use an access token instead' })).toBeNull();
    const list = screen.getByRole('list', { name: 'Connected' });
    expect(within(list).getByText('Token “Claude Code”')).toBeTruthy();
    expect(within(list).getByRole('button', { name: 'Revoke Claude Code' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'What agents did' })).toBeNull();
    // "(MCP)" is gone from the page's words.
    expect(document.body.textContent).not.toContain('MCP');
  });

  it('on Max: a new token is shown once, with how to connect, and never in the list', async () => {
    let made = false;
    const calls = stubApi({
      ...billing('max'),
      'GET /api/v1/tokens': () => ({ status: 200, body: made ? [summary] : [] }),
      'GET /api/v1/tokens/activity': { status: 200, body: [] },
      'POST /api/v1/tokens': () => {
        made = true;
        return { status: 201, body: { token: TOKEN, accessToken: summary } };
      },
    });
    renderApp(<AgentsSection />);
    expect(await screen.findByText(/^Nothing yet\./u)).toBeTruthy();
    expect(screen.getByText('Nothing is connected.')).toBeTruthy();
    // Connecting comes first: pick the agent, copy one line, and it asks in the browser.
    const url = mcpUrl(window.location.origin);
    const connect = within(screen.getByRole('region', { name: 'Connect an agent' }));
    expect(connect.getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual([
      'Claude Code',
    ]);
    expect(connect.getByLabelText('For Claude Code').textContent).toBe(
      `claude mcp add --transport http dotpane ${url}`,
    );
    expect(
      connect.getByText(/opens Dotpane in your browser and asks you to allow it/u),
    ).toBeTruthy();
    await userEvent.click(connect.getByRole('button', { name: 'Cursor' }));
    expect(JSON.parse(connect.getByLabelText('For Cursor').textContent)).toEqual({
      mcpServers: { dotpane: { url } },
    });
    await userEvent.click(connect.getByRole('button', { name: /^Claude$/u }));
    expect(connect.getByLabelText('For Claude').textContent).toBe(url);
    // An agent that can't sign in: a token.
    await userEvent.click(connect.getByRole('button', { name: 'Use an access token instead' }));
    let dialog = screen.getByRole('dialog', { name: 'New access token' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Claude Code');
    await choose(within(dialog).getByLabelText('Access'), 'read');
    await choose(within(dialog).getByLabelText('Expires after'), '90');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create token' }));
    dialog = await screen.findByRole('dialog', { name: 'Connect your agent' });
    expect(within(dialog).getByLabelText('Access token').textContent).toBe(TOKEN);
    expect(within(dialog).getByText('Copy the token now. It won’t be shown again.')).toBeTruthy();
    expect(within(dialog).getByText(mcpUrl(window.location.origin))).toBeTruthy();
    // The command on screen has a placeholder; the full one is only copied.
    expect(
      within(dialog).getByText(/claude mcp add --transport http dotpane/).textContent,
    ).toContain('<token>');
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Claude Code',
      scope: 'read',
      expiresInDays: 90,
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    const list = await screen.findByRole('list', { name: 'Connected' });
    expect(within(list).getByRole('listitem').textContent).toContain(
      'Token “Claude Code”Can read and build · never used · ends Dec 16, 2026',
    );
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('revoking asks first, then deletes the token', async () => {
    const calls = stubApi({
      ...billing('max'),
      'GET /api/v1/tokens': { status: 200, body: [summary] },
      'GET /api/v1/tokens/activity': {
        status: 200,
        body: [
          {
            action: 'mcp.call',
            tool: 'create_pane',
            ok: false,
            tokenName: 'Claude Code',
            createdAt: '2026-11-16T10:00:00.000Z',
          },
          {
            action: 'token.create',
            tool: null,
            ok: null,
            tokenName: 'Claude Code',
            createdAt: '2026-11-16T09:00:00.000Z',
          },
        ],
      },
      [`DELETE /api/v1/tokens/${T1}`]: { status: 204, body: undefined },
    });
    renderApp(<AgentsSection />);
    // What agents did, in sentences.
    const activity = await screen.findByRole('list', { name: 'What agents did' });
    expect(
      within(activity)
        .getAllByRole('listitem')
        .map((li) => li.firstElementChild?.textContent),
    ).toEqual([
      'Claude Code tried to make a pane, and it didn’t work',
      'You made the token “Claude Code”',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Revoke Claude Code' }));
    const dialog = screen.getByRole('dialog', { name: 'Revoke Claude Code?' });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke token' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(T1))).toBe(true);
    });
  });

  it('connection commands use the app origin and the bearer header', () => {
    const c = connectCommands('https://dotpane.com', 'TOKEN');
    expect(c.claudeCode).toBe(
      'claude mcp add --transport http dotpane https://dotpane.com/api/v1/mcp --header "Authorization: Bearer TOKEN"',
    );
    expect(JSON.parse(c.json)).toEqual({
      mcpServers: {
        dotpane: {
          type: 'http',
          url: 'https://dotpane.com/api/v1/mcp',
          headers: { Authorization: 'Bearer TOKEN' },
        },
      },
    });
  });

  it('apps and tokens are one list; an app is disconnected after asking', async () => {
    const G1 = '01930000-0000-7000-8000-0000000000d1';
    const calls = stubApi({
      ...billing('max'),
      'GET /api/v1/tokens': {
        status: 200,
        body: [{ ...summary, name: 'work laptop', scope: 'read' }],
      },
      'GET /api/v1/tokens/activity': { status: 200, body: [] },
      'GET /api/v1/oauth/grants': {
        status: 200,
        body: [
          {
            id: G1,
            clientName: 'Claude Code',
            scope: 'build',
            createdAt: '2026-11-16T09:00:00.000Z',
            expiresAt: '2026-12-24T09:00:00.000Z',
            lastUsedAt: null,
          },
        ],
      },
      [`DELETE /api/v1/oauth/grants/${G1}`]: { status: 204, body: undefined },
    });
    renderApp(<AgentsSection />);
    const list = await screen.findByRole('list', { name: 'Connected' });
    await waitFor(() => {
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('Claude CodeCan read and build · never used · ends Dec 24, 2026'),
      expect.stringContaining('Token “work laptop”Can only read'),
    ]);
    await userEvent.click(within(list).getByRole('button', { name: 'Disconnect Claude Code' }));
    const dialog = screen.getByRole('dialog', { name: 'Disconnect Claude Code?' });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(G1))).toBe(true);
    });
  });

  it('what an agent did reads as a sentence, whatever the tool', () => {
    const call = (tool: string | null, ok = true, tokenName: string | null = 'Cursor') =>
      didText({ action: 'mcp.call', tool, ok, tokenName });
    expect(call('create_pane')).toBe('Cursor made a pane');
    expect(call('list_secrets')).toBe('Cursor read the names of your keys');
    expect(call('add_pane_to_canvas', false)).toBe(
      'Cursor tried to put a pane on a canvas, and it didn’t work',
    );
    // A tool this build doesn't know yet still reads, by its name.
    expect(call('rotate_everything')).toBe('Cursor used rotate_everything');
    expect(call('list_panes', false)).toBe('Cursor tried to use list_panes, and it didn’t work');
    expect(call(null, true, null)).toBe('An agent used a tool');
    expect(didText({ action: 'oauth.grant', tool: null, ok: null, tokenName: 'Claude' })).toBe(
      'You connected Claude',
    );
    expect(didText({ action: 'token.revoke', tool: null, ok: null, tokenName: 'laptop' })).toBe(
      'You revoked the token “laptop”',
    );
    expect(connectSteps('https://dotpane.com').map((s) => s.name)).toEqual([
      'Claude Code',
      'Claude',
      'Cursor',
      'Another agent',
    ]);
  });
});
