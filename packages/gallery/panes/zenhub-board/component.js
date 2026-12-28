// The pipelines of a ZenHub workspace board every 10 minutes: how many issues sit in each, with
// their estimates and the top issues. One GraphQL query per refresh; the workspace ID is stored.
const URL_GQL = 'https://api.zenhub.com/public/graphql';
const AUTH = { authorization: 'Bearer {{secrets.ZENHUB_KEY}}', 'content-type': 'application/json' };
const PER = 30;
const list = document.getElementById('list');
const title = document.getElementById('title');
const note = document.getElementById('note');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.gql) return `ZenHub said: ${String(err.gql).slice(0, 140)}`;
  if (err?.status === 401 || err?.status === 403)
    return `ZenHub answered ${err.status}; check the API key.`;
  if (err?.status === 404) return 'ZenHub found no workspace with that name.';
  if (err?.status === 429) return 'ZenHub is limiting calls; trying again soon.';
  if (err?.status) return `ZenHub answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your ZenHub API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'ZenHub did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach ZenHub (${code}).`
    : 'ZenHub sent an answer the pane could not read.';
}

async function gql(query, variables) {
  const res = await dash.fetch(URL_GQL, {
    method: 'POST',
    headers: AUTH,
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw Object.assign(new Error('zenhub'), { status: res.status });
  const out = /** @type {any} */ (await res.json());
  if (Array.isArray(out?.errors) && out.errors.length > 0)
    throw Object.assign(new Error('zenhub'), { gql: out.errors[0]?.message ?? 'error' });
  return out.data;
}

const WORKSPACES = `query Workspaces($q: String!) {
  viewer { searchWorkspaces(query: $q) { nodes { id name } } }
}`;

const BOARD = `query Board($id: ID!) {
  workspace(id: $id) {
    id
    name
    pipelinesConnection(first: 20) {
      nodes {
        id
        name
        issues(first: ${PER}) {
          nodes { id number title pullRequest estimate { value } repository { name } }
        }
      }
    }
  }
}`;

const wanted = () => String(dash.props.workspace ?? '').trim();

async function workspaceId() {
  const key = `ws:${wanted().toLowerCase()}`;
  const stored = await dash.storage.get(key);
  if (typeof stored === 'string') return stored;
  const data = await gql(WORKSPACES, { q: wanted() });
  const nodes = data?.viewer?.searchWorkspaces?.nodes ?? [];
  const ws = nodes.find((w) => String(w.name).toLowerCase() === wanted().toLowerCase()) ?? nodes[0];
  if (!ws?.id) throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(key, ws.id);
  return ws.id;
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

async function load() {
  try {
    const id = await workspaceId();
    const data = await gql(BOARD, { id });
    const ws = data?.workspace;
    if (!ws) throw Object.assign(new Error('none'), { status: 404 });
    const pipes = ws.pipelinesConnection?.nodes ?? [];
    let issues = 0;
    let points = 0;
    const rows = pipes.map((p) => {
      const nodes = p.issues?.nodes ?? [];
      const est = nodes.reduce((a, i) => a + (Number(i.estimate?.value) || 0), 0);
      issues += nodes.length;
      points += est;
      return { p, nodes, est };
    });
    const most = Math.max(1, ...rows.map((r) => r.nodes.length));
    title.textContent = ws.name || 'ZenHub board';
    note.textContent = `${issues} issues${points ? ` · ${points} pts` : ''}`;
    say(rows.length === 0 ? 'This workspace has no pipelines yet.' : '');
    list.replaceChildren(
      ...rows.map(({ p, nodes, est }) => {
        const li = document.createElement('li');
        const count = `${nodes.length}${nodes.length >= PER ? '+' : ''}${est ? ` · ${est} pts` : ''}`;
        const meter = chip('', 'meter');
        const fill = document.createElement('span');
        fill.style.width = `${(nodes.length / most) * 100}%`;
        meter.append(fill);
        const meta = chip('', 'meta');
        meta.dataset.dashPrivate = '';
        for (const i of nodes.slice(0, 2))
          meta.append(chip(`${i.pullRequest ? 'PR ' : ''}#${i.number ?? ''} ${i.title ?? ''}`));
        li.append(chip(p.name || 'Pipeline', 'name'), chip(count, 'side'), meter, meta);
        return li;
      }),
    );
  } catch (err) {
    if (err?.status === 401 || err?.status === 404)
      await dash.storage.remove(`ws:${wanted().toLowerCase()}`);
    dash.log('ZenHub call failed:', err?.status ?? err?.code ?? err?.gql ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
