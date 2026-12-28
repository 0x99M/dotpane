// A ZenHub workspace board as columns every 10 minutes, with estimate points per pipeline, and two
// actions per issue: set its estimate, or move it to another pipeline (both GraphQL mutations).
const URL_GQL = 'https://api.zenhub.com/public/graphql';
const AUTH = { authorization: 'Bearer {{secrets.ZENHUB_KEY}}', 'content-type': 'application/json' };
const PER = 50;
const POINTS = ['', '1', '2', '3', '5', '8', '13', '21'];
const board = document.getElementById('board');
const title = document.getElementById('title');
const summary = document.getElementById('summary');
const message = document.getElementById('message');

let ws = null;
let pipes = [];
let busy = false;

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
          nodes {
            id number title pullRequest
            estimate { value }
            repository { name }
            labels(first: 3) { nodes { name color } }
          }
        }
      }
    }
  }
}`;

const MOVE = `mutation Move($input: MoveIssueInput!, $workspaceId: ID!) {
  moveIssue(input: $input) { issue { id pipelineIssue(workspaceId: $workspaceId) { pipeline { id } } } }
}`;

const ESTIMATE = `mutation Estimate($input: SetEstimateInput!) {
  setEstimate(input: $input) { issue { id estimate { value } } }
}`;

const wanted = () => String(dash.props.workspace ?? '').trim();

async function workspaceId() {
  const key = `ws:${wanted().toLowerCase()}`;
  const stored = await dash.storage.get(key);
  if (typeof stored === 'string') return stored;
  const data = await gql(WORKSPACES, { q: wanted() });
  const nodes = data?.viewer?.searchWorkspaces?.nodes ?? [];
  const found =
    nodes.find((w) => String(w.name).toLowerCase() === wanted().toLowerCase()) ?? nodes[0];
  if (!found?.id) throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(key, found.id);
  return found.id;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(value, label, selected) {
  const o = /** @type {HTMLOptionElement} */ (el('option', '', label));
  o.value = value;
  o.selected = selected;
  return o;
}

const points = (nodes) => nodes.reduce((a, i) => a + (Number(i.estimate?.value) || 0), 0);

async function act(text, run) {
  if (busy) return;
  busy = true;
  try {
    await run();
    say(text);
  } catch (err) {
    say(problem(err));
  }
  busy = false;
  render();
}

function moveIssue(issue, from, toId) {
  const to = pipes.find((p) => p.id === toId);
  if (!to || to.id === from.id) return;
  void act(`#${issue.number ?? ''} moved to ${to.name}.`, async () => {
    await gql(MOVE, {
      input: { pipelineId: to.id, issueId: issue.id, position: 0 },
      workspaceId: ws.id,
    });
    from.issues.nodes = from.issues.nodes.filter((i) => i.id !== issue.id);
    to.issues.nodes = [issue, ...(to.issues?.nodes ?? [])];
  });
}

function setEstimate(issue, value) {
  const n = value === '' ? null : Number(value);
  void act(
    `#${issue.number ?? ''} estimate ${n === null ? 'cleared' : `set to ${n}`}.`,
    async () => {
      const data = await gql(ESTIMATE, { input: { issueId: issue.id, value: n } });
      issue.estimate = data?.setEstimate?.issue?.estimate ?? (n === null ? null : { value: n });
    },
  );
}

function card(issue, pipe) {
  const li = el('li', 'card');
  li.dataset.dashPrivate = '';
  const head = el('span', 'name', issue.title || 'Untitled');
  const meta = el('span', 'meta');
  meta.append(
    el(
      'span',
      'chip',
      `${issue.pullRequest ? 'PR' : ''} ${issue.repository?.name ?? ''}#${issue.number ?? ''}`.trim(),
    ),
  );
  for (const l of issue.labels?.nodes ?? []) {
    const tag = el('span', 'chip status', l.name ?? '');
    const color = String(l.color ?? '').replace(/^#?/, '#');
    if (/^#[0-9a-f]{6}$/i.test(color)) tag.style.setProperty('--dot', color);
    meta.append(tag);
  }
  const controls = el('span', 'controls');
  const est = /** @type {HTMLSelectElement} */ (el('select'));
  est.setAttribute('aria-label', `Estimate for #${issue.number ?? ''}`);
  const value = issue.estimate?.value;
  const values = POINTS.includes(String(value ?? '')) ? POINTS : [...POINTS, String(value)];
  for (const v of values)
    est.append(option(v, v === '' ? 'No est.' : `${v} pts`, String(value ?? '') === v));
  est.disabled = busy;
  est.addEventListener('change', () => setEstimate(issue, est.value));
  const to = /** @type {HTMLSelectElement} */ (el('select'));
  to.setAttribute('aria-label', `Move #${issue.number ?? ''} to pipeline`);
  for (const p of pipes)
    to.append(option(p.id, p.id === pipe.id ? 'Move to…' : p.name, p.id === pipe.id));
  to.disabled = busy;
  to.addEventListener('change', () => moveIssue(issue, pipe, to.value));
  controls.append(est, to);
  li.append(head, meta, controls);
  return li;
}

function render() {
  title.textContent = ws?.name || 'ZenHub board';
  const all = pipes.flatMap((p) => p.issues?.nodes ?? []);
  const unestimated = all.filter((i) => !i.estimate?.value && !i.pullRequest).length;
  summary.textContent = `${all.length} issues · ${points(all)} pts${unestimated ? ` · ${unestimated} without estimate` : ''}`;
  board.replaceChildren(
    ...pipes.map((p) => {
      const col = el('section', 'column');
      col.setAttribute('aria-label', p.name ?? 'Pipeline');
      const nodes = p.issues?.nodes ?? [];
      const head = el('h3', '');
      head.append(
        el('span', '', p.name || 'Pipeline'),
        el(
          'span',
          'count',
          `${nodes.length}${nodes.length >= PER ? '+' : ''} · ${points(nodes)} pts`,
        ),
      );
      const ol = el('ol');
      ol.append(...nodes.map((i) => card(i, p)));
      col.append(head, nodes.length ? ol : el('p', 'empty', 'Empty'));
      return col;
    }),
  );
}

async function load() {
  if (busy) return;
  try {
    const id = await workspaceId();
    const data = await gql(BOARD, { id });
    if (!data?.workspace) throw Object.assign(new Error('none'), { status: 404 });
    ws = data.workspace;
    pipes = ws.pipelinesConnection?.nodes ?? [];
    say(pipes.length === 0 ? 'This workspace has no pipelines yet.' : '');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 404)
      await dash.storage.remove(`ws:${wanted().toLowerCase()}`);
    dash.log('ZenHub call failed:', err?.status ?? err?.code ?? err?.gql ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
