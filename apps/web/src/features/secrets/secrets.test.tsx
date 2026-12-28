// @vitest-environment happy-dom
// Keys (OQ-116, screen 14; UI-BASIC §3.5, FR-08): a card per key under its service's name; the
// value is write-only and never pre-filled (SEC-03); adding takes two steps and, for a service
// the Gallery knows, no typing of names or hosts; hosts are checked like the api does; deleting
// a key that panes use says which will stop before anything is deleted (FR-08.4).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { timeAgo } from '../../lib/format.ts';
import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { hostError } from './HostsInput.tsx';
import { freeName, hostList, needsOwnHost, serviceFor } from './keys.ts';
import { KeysView } from './KeysView.tsx';

setupDom();

const S1 = '01930000-0000-7000-8000-0000000000e1';
const S2 = '01930000-0000-7000-8000-0000000000e2';
const C1 = '01930000-0000-7000-8000-0000000000c1';
const P1 = '01930000-0000-7000-8000-0000000000a1';
const VALUE = 'dp_test_secret_value_7f3a9c2e';

const secret = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  hint: 'dp_t…9c2e',
  weak: false,
  allowedHosts: ['api.github.com'],
  placement: 'header',
  bindingCount: 0,
  lastUsedAt: null,
  ...extra,
});

const GITHUB = {
  name: 'GitHub',
  hosts: ['api.github.com'],
  slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub key', varies: true }],
  panes: 15,
  slugs: ['github-issues'],
};
const STRIPE = {
  name: 'Stripe',
  hosts: ['api.stripe.com'],
  slots: [{ name: 'STRIPE_KEY', label: 'Stripe restricted key', varies: true }],
  panes: 4,
  slugs: ['stripe-balance'],
};
const TRELLO = {
  name: 'Trello',
  hosts: ['api.trello.com'],
  slots: [
    {
      name: 'TRELLO_KEY',
      label: 'Trello API key (from your Power-Up’s admin page)',
      varies: false,
    },
    { name: 'TRELLO_TOKEN', label: 'Trello token made with that key', varies: false },
  ],
  panes: 2,
  slugs: ['trello-board'],
};
const JIRA = {
  name: 'Jira',
  hosts: ['*.atlassian.net'],
  slots: [{ name: 'JIRA_TOKEN', label: 'Atlassian API token', varies: false }],
  panes: 1,
  slugs: ['jira-issues'],
};
const SERVICES = [GITHUB, STRIPE, TRELLO, JIRA];

const TWO = [
  secret(S1, 'GITHUB_TOKEN', { bindingCount: 2, lastUsedAt: '2026-11-08T10:00:00.000Z' }),
  secret(S2, 'SHORT', { hint: '••••', weak: true, allowedHosts: ['api.example.com'] }),
];

function server(list: ReturnType<typeof secret>[] = TWO) {
  return stubApi({
    'GET /api/v1/secrets': { status: 200, body: list },
    'GET /api/v1/secrets/services': { status: 200, body: { services: SERVICES } },
    'GET /api/v1/secrets/usages': {
      status: 200,
      body: {
        secrets: list.map((s) => ({
          secretId: s.id,
          createdAt: new Date().toISOString(),
          panes:
            s.id === S1
              ? [
                  {
                    paneId: P1,
                    paneName: 'Weather',
                    gallerySlug: null,
                    canvasId: C1,
                    canvasName: 'Home',
                  },
                ]
              : [],
        })),
      },
    },
    'POST /api/v1/secrets': (call) => {
      const body = call.body as { name: string };
      if (body.name === 'TAKEN')
        return {
          status: 409,
          body: {
            ...problem(409, 'VALIDATION_FAILED', 'Fix the fields.'),
            errors: [{ path: 'name', message: 'You already have a key with this name' }],
          },
        };
      return { status: 201, body: secret('01930000-0000-7000-8000-0000000000e3', body.name) };
    },
    [`PATCH /api/v1/secrets/${S1}`]: { status: 200, body: secret(S1, 'GITHUB_TOKEN') },
    [`DELETE /api/v1/secrets/${S2}`]: { status: 204 },
    [`DELETE /api/v1/secrets/${S1}`]: {
      status: 409,
      body: {
        ...problem(409, 'SECRET_IN_USE', 'In use.'),
        usages: [{ paneName: 'Late pane', canvasId: C1, canvasName: 'Home' }],
      },
    },
    [`DELETE /api/v1/secrets/${S1}?confirm=true`]: { status: 204 },
  });
}

const valueField = (label = 'Paste the key') => screen.getByLabelText<HTMLInputElement>(label);
const posted = (calls: ReturnType<typeof server>) => calls.find((c) => c.method === 'POST')?.body;
const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });

describe('hostError (FR-08.5)', () => {
  it('exact hostnames only, no duplicates, at most the limit', () => {
    expect(hostError('api.github.com', [], 10)).toBeUndefined();
    expect(hostError('api.github.com', ['api.github.com'], 10)).toBe(
      'api.github.com is already in the list.',
    );
    expect(hostError('b.example.com', ['a.example.com'], 1)).toBe('At most 1 hosts.');
    expect(hostError('*.github.com', [], 10)).toBeDefined();
    expect(hostError('10.0.0.1', [], 10)).toBeDefined();
    expect(hostError('localhost', [], 10)).toBeDefined();
  });
});

describe('what a key is for (OQ-116)', () => {
  it('a key’s service is read from where it may be sent, preferring a slot of the same name', () => {
    expect(serviceFor({ name: 'GITHUB_TOKEN', allowedHosts: ['api.github.com'] }, SERVICES)).toBe(
      GITHUB,
    );
    // Any name, the service's host.
    expect(serviceFor({ name: 'WORK', allowedHosts: ['api.stripe.com'] }, SERVICES)).toBe(STRIPE);
    // A host pattern matches the user's own address, and nothing shorter.
    expect(serviceFor({ name: 'J', allowedHosts: ['acme.atlassian.net'] }, SERVICES)).toBe(JIRA);
    expect(serviceFor({ name: 'J', allowedHosts: ['atlassian.net'] }, SERVICES)).toBeUndefined();
    expect(serviceFor({ name: 'X', allowedHosts: ['api.example.com'] }, SERVICES)).toBeUndefined();
    // Two services on one host: the one that names the slot.
    const other = {
      ...GITHUB,
      name: 'GitHub Apps',
      slots: [{ name: 'APP', label: 'GitHub App key', varies: false }],
    };
    expect(serviceFor({ name: 'APP', allowedHosts: ['api.github.com'] }, [GITHUB, other])).toBe(
      other,
    );
    expect(needsOwnHost(JIRA)).toBe(true);
    expect(needsOwnHost(GITHUB)).toBe(false);
  });

  it('host lists, free names and times read as words', () => {
    expect(hostList(['a.com'])).toBe('a.com');
    expect(hostList(['a.com', 'b.com'])).toBe('a.com and b.com');
    expect(hostList(['a.com', 'b.com', 'c.com', 'd.com'])).toBe('a.com, b.com and 2 more');
    expect(freeName('GITHUB_TOKEN', [])).toBe('GITHUB_TOKEN');
    expect(freeName('GITHUB_TOKEN', ['GITHUB_TOKEN', 'GITHUB_TOKEN_2'])).toBe('GITHUB_TOKEN_3');
    const now = new Date('2026-11-24T12:00:00Z');
    const ago = (ms: number) => timeAgo(new Date(now.getTime() - ms).toISOString(), now);
    expect(ago(20_000)).toBe('just now');
    expect(ago(60_000)).toBe('a minute ago');
    expect(ago(5 * 60_000)).toBe('5 minutes ago');
    expect(ago(60 * 60_000)).toBe('an hour ago');
    expect(ago(3 * 3_600_000)).toBe('3 hours ago');
    expect(ago(26 * 3_600_000)).toBe('yesterday');
    expect(ago(4 * 86_400_000)).toBe('4 days ago');
    expect(ago(40 * 86_400_000)).toBe('on Oct 15, 2026');
  });
});

describe('KeysView', () => {
  it('a card per key: its service, the hint (with the weak flag), where it goes, the panes that use it and its last use; never a value', async () => {
    server();
    renderApp(<KeysView />);
    const github = await screen.findByRole('listitem', { name: 'GitHub key' });
    expect(within(github).getByRole('heading', { name: 'GitHub' })).toBeTruthy();
    expect(within(github).getByText('GITHUB_TOKEN · dp_t…9c2e')).toBeTruthy();
    expect(within(github).getByText('In use')).toBeTruthy();
    expect(within(github).getByText('api.github.com')).toBeTruthy();
    expect(within(github).queryByText('Short value')).toBeNull();
    const used = await within(github).findByRole('list', { name: 'Panes that use the GitHub key' });
    expect(within(used).getByText('Weather')).toBeTruthy();
    expect(within(used).getByRole('link', { name: 'Home' }).getAttribute('href')).toBe(`/c/${C1}`);
    expect(within(github).getByText(/^Last used /)).toBeTruthy();

    // A key of the user's own making goes by its name.
    const short = screen.getByRole('listitem', { name: 'SHORT key' });
    expect(within(short).getByText('••••')).toBeTruthy();
    expect(within(short).getByText('Short value')).toBeTruthy();
    expect(within(short).getByText('Not used yet')).toBeTruthy();
    expect(within(short).getByText('No pane uses it yet.')).toBeTruthy();
    expect(await within(short).findByText('Added just now')).toBeTruthy();

    expect(await screen.findByText('2 keys · 1 pane uses them')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'How a key stays safe' })).toBeTruthy();
    expect(document.body.textContent).not.toContain(VALUE);
  });

  it('a key no pane uses says how many Gallery panes work with it, and links to them', async () => {
    server([secret(S2, 'STRIPE_KEY', { allowedHosts: ['api.stripe.com'], placement: 'anywhere' })]);
    renderApp(<KeysView />);
    const stripe = await screen.findByRole('listitem', { name: 'Stripe key' });
    expect(within(stripe).getByText(/may go in the address or the body/)).toBeTruthy();
    expect(within(stripe).getByText(/4 Gallery panes work with a Stripe key\./)).toBeTruthy();
    expect(within(stripe).getByRole('link', { name: 'See them' }).getAttribute('href')).toBe(
      '/gallery?q=Stripe',
    );
    const ready = screen.getByRole('region', { name: 'Panes for the keys you have' });
    expect(
      within(ready)
        .getByRole('link', { name: /4 panes/ })
        .getAttribute('href'),
    ).toBe('/gallery?q=Stripe');
    expect(screen.getByText('1 key')).toBeTruthy();
  });

  it('TC-SC-023 add, for a service the Gallery knows: look at it, continue, paste the key; the name and where it goes are filled in (OQ-127)', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a key' }));
    const first = screen.getByRole('dialog', { name: 'Add a key' });
    expect(within(first).getByText('Step 1 of 2 · Which service is it for?')).toBeTruthy();
    const services = await within(first).findByRole('list', { name: 'Services' });
    expect(within(services).getAllByRole('button')).toHaveLength(4);
    // Each says how many Gallery panes its key runs, and whether the user has one (OQ-127).
    const github = within(services).getByRole('button', { name: /GitHub\s*15 Gallery panes/ });
    expect(github.textContent).toContain('You have one');
    expect(within(services).getByRole('button', { name: /Stripe/ }).textContent).not.toContain(
      'You have one',
    );
    // The first service is the one looked at, on the right, until another is chosen.
    const looking = within(first).getByRole('region', { name: 'The chosen service' });
    expect(within(looking).getByRole('heading', { name: 'GitHub' })).toBeTruthy();
    expect(github.getAttribute('aria-pressed')).toBe('true');
    // The search narrows the services, by name or address.
    await userEvent.type(within(first).getByLabelText('Search services'), 'stripe.com');
    expect(within(services).getAllByRole('button')).toHaveLength(1);
    // A click shows the service: what its key runs, with a picture, and where the key is sent.
    await userEvent.click(within(services).getByRole('button', { name: /Stripe/ }));
    expect(screen.queryByRole('dialog', { name: 'Your Stripe key' })).toBeNull();
    expect(within(looking).getByRole('heading', { name: 'Stripe' })).toBeTruthy();
    expect(within(looking).getByText('A Stripe key runs 4 Gallery panes')).toBeTruthy();
    expect(within(looking).getByText('Your key is sent only to api.stripe.com')).toBeTruthy();
    expect(looking.querySelector('img')?.getAttribute('src')).toBe(
      '/pane-pictures/stripe-balance.webp',
    );
    expect(within(looking).getByRole('link', { name: 'See all 4' }).getAttribute('href')).toBe(
      '/gallery?q=Stripe',
    );
    // "Continue" goes on to the second step.
    await userEvent.click(within(first).getByRole('button', { name: 'Continue with Stripe' }));

    const dialog = screen.getByRole('dialog', { name: 'Your Stripe key' });
    expect(
      within(dialog).getByText(/Stripe restricted key\. Each pane says which access/),
    ).toBeTruthy();
    // Where to find the key at the service, for the services most used.
    expect(
      within(dialog).getByText(/^in the Stripe Dashboard, open Developers → API keys/u),
    ).toBeTruthy();
    expect(within(dialog).getByText('Where to find it:')).toBeTruthy();
    expect(within(dialog).getByText('api.stripe.com')).toBeTruthy();
    expect(within(dialog).getByText('STRIPE_KEY')).toBeTruthy();
    expect(within(dialog).getByText('In a header only')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Name')).toBeNull();
    expect(valueField().value).toBe('');
    expect(valueField().type).toBe('password');
    expect(valueField().autocomplete).toBe('new-password');
    await userEvent.type(valueField(), VALUE);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Show' }));
    expect(valueField().type).toBe('text');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
    expect(valueField().type).toBe('password');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save key' }));
    await closed();
    expect(posted(calls)).toEqual({
      name: 'STRIPE_KEY',
      value: VALUE,
      allowedHosts: ['api.stripe.com'],
      placement: 'header',
    });
    expect(document.body.textContent).not.toContain(VALUE);
  });

  it('add: a second key for a service gets a free name, said before saving; "Change these" opens the fields', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a key' }));
    // Enter on a service goes straight on, without "Continue".
    (await screen.findByRole('button', { name: /GitHub\s*15 Gallery panes/ })).focus();
    await userEvent.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: 'Your GitHub key' });
    expect(
      within(dialog).getByText(
        'You already have GITHUB_TOKEN, so this one will be called GITHUB_TOKEN_2.',
      ),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change these' }));
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name').value).toBe('GITHUB_TOKEN_2');
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'It may also go in the address or the body' }),
    );
    await userEvent.type(valueField(), VALUE);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save key' }));
    await closed();
    expect(posted(calls)).toEqual({
      name: 'GITHUB_TOKEN_2',
      value: VALUE,
      allowedHosts: ['api.github.com'],
      placement: 'anywhere',
    });
  });

  it('add: a service with two keys asks which one; one on the user’s own address asks for it', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a key' }));
    await userEvent.click(await screen.findByRole('button', { name: /Trello/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Trello' }));
    const trello = screen.getByRole('dialog', { name: 'Your Trello key' });
    const which = within(trello).getByRole('radiogroup');
    expect(within(which).getAllByRole('radio')).toHaveLength(2);
    expect(within(trello).getByText('TRELLO_KEY')).toBeTruthy();
    await userEvent.click(
      within(which).getByRole('radio', { name: 'Trello token made with that key' }),
    );
    expect(within(trello).getByText('TRELLO_TOKEN')).toBeTruthy();
    // Back to the services.
    await userEvent.click(within(trello).getByRole('button', { name: 'Back' }));
    // A double click goes straight on too.
    await userEvent.dblClick(await screen.findByRole('button', { name: /Jira/ }));
    const jira = screen.getByRole('dialog', { name: 'Your Jira key' });
    expect(
      within(jira).getByText('Your own Jira address: it ends in .atlassian.net.'),
    ).toBeTruthy();
    await userEvent.type(valueField(), VALUE);
    await userEvent.click(within(jira).getByRole('button', { name: 'Save key' }));
    expect(within(jira).getByRole('alert').textContent).toBe(
      'Add at least one place it may be sent.',
    );
    await userEvent.type(
      within(jira).getByLabelText('Where it may be sent', { selector: 'input' }),
      'acme.atlassian.net{Enter}',
    );
    await userEvent.click(within(jira).getByRole('button', { name: 'Save key' }));
    await closed();
    expect(posted(calls)).toMatchObject({
      name: 'JIRA_TOKEN',
      allowedHosts: ['acme.atlassian.net'],
    });
  });

  it('add, "Something else": an uppercase name, hosts as chips, checks in the form, field errors from the api, and the value cleared after a failure', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a key' }));
    await userEvent.click(await screen.findByRole('button', { name: /Something else/ }));
    const dialog = screen.getByRole('dialog', { name: 'Add a key' });
    const save = () => userEvent.click(within(dialog).getByRole('button', { name: 'Save key' }));
    const name = within(dialog).getByLabelText<HTMLInputElement>('Name');
    await userEvent.type(name, '1bad');
    expect(name.value).toBe('1BAD');
    await save();
    expect(within(dialog).getByRole('alert').textContent).toContain('starting with a letter');
    await userEvent.clear(name);
    await userEvent.type(name, 'taken');
    await save();
    expect(within(dialog).getByRole('alert').textContent).toBe('Paste the key.');
    await userEvent.type(valueField(), VALUE);
    await save();
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Add at least one place it may be sent.',
    );
    const hosts = within(dialog).getByLabelText('Where it may be sent', { selector: 'input' });
    await userEvent.type(hosts, '*.example.com{Enter}');
    expect(within(dialog).getAllByRole('alert').at(0)?.textContent).not.toBe('');
    await userEvent.clear(hosts);
    await userEvent.type(hosts, 'API.Example.com{Enter}');
    expect(within(dialog).getByRole('list', { name: 'Where it may be sent' }).textContent).toBe(
      'api.example.com',
    );
    await save();
    expect(await within(dialog).findByText('You already have a key with this name')).toBeTruthy();
    expect(valueField().value).toBe('');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(posted(calls)).toEqual({
      name: 'TAKEN',
      value: VALUE,
      allowedHosts: ['api.example.com'],
      placement: 'header',
    });
  });

  it('replace: the value field starts empty ("leave empty to keep"); a new value, or only where it is sent', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Replace the GitHub key' }));
    const dialog = screen.getByRole('dialog', { name: 'Replace the GitHub key' });
    // Which key it is, under the title (OQ-127): its name and its last characters.
    expect(within(dialog).getByText('GITHUB_TOKEN · dp_t…9c2e')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'Panes that use it carry on with the new one. The old one is erased from Dotpane.',
      ),
    ).toBeTruthy();
    expect(valueField('New key').value).toBe('');
    expect(within(dialog).getByText('Leave empty to keep the one stored.')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Name')).toBeNull();
    await userEvent.type(valueField('New key'), 'new-value-123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await closed();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      value: 'new-value-123456',
      allowedHosts: ['api.github.com'],
      placement: 'header',
    });

    await userEvent.click(screen.getByRole('button', { name: 'More for the GitHub key' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Change where it’s sent' }));
    const change = screen.getByRole('dialog', { name: 'Change the GitHub key' });
    await userEvent.click(within(change).getByRole('button', { name: 'Remove api.github.com' }));
    await userEvent.type(
      within(change).getByLabelText('Where it may be sent', { selector: 'input' }),
      'api.github.io{Enter}',
    );
    await userEvent.click(within(change).getByRole('button', { name: 'Save' }));
    await closed();
    expect(calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({
      allowedHosts: ['api.github.io'],
      placement: 'header',
    });
  });

  it('delete a key no pane uses, after confirming; it says the key still works at its service', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'More for the SHORT key' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete the SHORT key?' });
    expect(within(dialog).getByText('SHORT · ••••')).toBeTruthy();
    expect(within(dialog).getByText(/It still works at its service: revoke it there/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete the key' }));
    await closed();
    expect(calls.find((c) => c.method === 'DELETE')?.url).toBe(`/api/v1/secrets/${S2}`);
  });

  it('delete a key panes use: it lists the panes that will stop before deleting, then deletes with confirm (FR-08.4)', async () => {
    const calls = server();
    renderApp(<KeysView />);
    await screen.findByRole('list', { name: 'Panes that use the GitHub key' });
    await userEvent.click(screen.getByRole('button', { name: 'More for the GitHub key' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete the GitHub key?' });
    expect(
      within(dialog).getByText('This pane will stop getting data until you give it another key:'),
    ).toBeTruthy();
    const stopping = within(dialog).getByRole('list', { name: 'Panes that will stop' });
    expect(within(stopping).getByText('Weather')).toBeTruthy();
    expect(within(stopping).getByRole('link', { name: 'Home' }).getAttribute('href')).toBe(
      `/c/${C1}`,
    );
    expect(within(dialog).getByText(/It still works at GitHub: revoke it there/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'More for the GitHub key' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete the key' }));
    await closed();
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
      `/api/v1/secrets/${S1}?confirm=true`,
    ]);
  });

  it('delete: a pane that began using the key after the page loaded is named, and asked about again', async () => {
    const calls = stubApi({
      'GET /api/v1/secrets': { status: 200, body: [secret(S1, 'GITHUB_TOKEN')] },
      'GET /api/v1/secrets/services': { status: 200, body: { services: SERVICES } },
      'GET /api/v1/secrets/usages': { status: 200, body: { secrets: [] } },
      [`DELETE /api/v1/secrets/${S1}`]: {
        status: 409,
        body: {
          ...problem(409, 'SECRET_IN_USE', 'In use.'),
          usages: [{ paneName: 'Late pane', canvasId: C1, canvasName: 'Home' }],
        },
      },
      [`DELETE /api/v1/secrets/${S1}?confirm=true`]: { status: 204 },
    });
    renderApp(<KeysView />);
    await userEvent.click(await screen.findByRole('button', { name: 'More for the GitHub key' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete the GitHub key?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete the key' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Late pane');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete the key' }));
    await closed();
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
      `/api/v1/secrets/${S1}`,
      `/api/v1/secrets/${S1}?confirm=true`,
    ]);
  });

  it('?create=SLOT opens step 2 for the service with that slot, or "Something else" with the name filled in; with no keys it offers the first', async () => {
    server([]);
    const known = renderApp(<KeysView createName="TRELLO_TOKEN" />);
    const trello = await screen.findByRole('dialog', { name: 'Your Trello key' });
    expect(
      within(trello)
        .getByRole('radio', { name: 'Trello token made with that key' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(within(trello).getByText('TRELLO_TOKEN')).toBeTruthy();
    known.unmount();

    renderApp(<KeysView createName="WEATHER_KEY" />);
    const dialog = await screen.findByRole('dialog', { name: 'Add a key' });
    expect((await within(dialog).findByLabelText<HTMLInputElement>('Name')).value).toBe(
      'WEATHER_KEY',
    );
    expect(valueField().value).toBe('');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: /Add your first key/ })).toBeTruthy();
    expect(screen.getByText(/A key lets a pane get your data from a service/)).toBeTruthy();
  });

  it('a failed load can be retried; without the list of services a key can still be added', async () => {
    stubApi({
      'GET /api/v1/secrets': { status: 500, body: problem(500, 'INTERNAL') },
      'GET /api/v1/secrets/services': { status: 500, body: problem(500, 'INTERNAL') },
      'GET /api/v1/secrets/usages': { status: 500, body: problem(500, 'INTERNAL') },
    });
    renderApp(<KeysView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Add a key' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a key' });
    expect(await within(dialog).findByText(/The list of services couldn’t be loaded/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Something else/ })).toBeTruthy();
  });
});
