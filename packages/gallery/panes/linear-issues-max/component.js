// Every 5 minutes one Linear GraphQL call: your open assigned issues by priority, each with a state
// menu (issueUpdate), and your teams' active cycles with progress and a scope/completed burn-up.
const API = 'https://api.linear.app/graphql';
const HEADERS = { authorization: '{{secrets.LINEAR_KEY}}', 'content-type': 'application/json' };
const QUERY = `query { viewer {
  assignedIssues(first: 100, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    nodes { id identifier title priority priorityLabel dueDate url state { id name type color } team { id key } cycle { id } }
  }
  teams(first: 10) { nodes { id key name
    states { nodes { id name type color position } }
    activeCycle { id number name startsAt endsAt progress scopeHistory completedScopeHistory }
  } }
} }`;
const MOVE = `mutation ($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success issue { id state { id name type color } } }
}`;
const GROUPS = [
  [1, 'Urgent'],
  [2, 'High'],
  [3, 'Medium'],
  [4, 'Low'],
  [0, 'No priority'],
];
const SVG_NS = 'http://www.w3.org/2000/svg';

const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
let issues = [];
let teams = [];
let tab = 'issues';

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const safeColor = (c) => (/^#[0-9a-f]{3,8}$/iu.test(String(c ?? '')) ? String(c) : '#c3c8d0');
const due = (i) =>
  i.dueDate ? Date.parse(String(i.dueDate).slice(0, 10)) : Number.POSITIVE_INFINITY;
const today = () => Date.parse(new Date().toISOString().slice(0, 10));

async function gql(query, variables) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Linear did not accept the API key. Check it in settings.');
  const data = /** @type {any} */ (await res.json());
  if (Array.isArray(data.errors) && data.errors.length > 0)
    throw new Error(`Linear: ${String(data.errors[0]?.message ?? 'the query failed')}`);
  if (!res.ok) throw new Error(`Linear answered ${res.status}.`);
  return data.data ?? {};
}

function why(err) {
  dash.log('Linear call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Linear API key in settings.';
  return err.code
    ? `Could not reach Linear (${String(err.code)}).`
    : String(err.message ?? 'Linear call failed.');
}

async function move(issue, stateId, select) {
  select.disabled = true;
  try {
    const data = await gql(MOVE, { id: String(issue.id), stateId });
    if (data.issueUpdate?.success !== true) throw new Error('Linear did not change the state.');
    show(
      `Moved ${String(issue.identifier)} to ${String(data.issueUpdate.issue?.state?.name ?? 'the new state')}.`,
    );
    await load(true);
  } catch (err) {
    select.disabled = false;
    select.value = String(issue.state?.id ?? '');
    show(why(err));
  }
}

function issueRow(i) {
  const li = el('li');
  const dot = el('span', 'dot');
  dot.style.background = safeColor(i.state?.color);
  const name = priv(el('span', 'name'));
  name.append(el('span', 'key', String(i.identifier ?? '')), String(i.title ?? ''));
  const team = teams.find((t) => t.id === i.team?.id);
  const states = (Array.isArray(team?.states?.nodes) ? team.states.nodes : [])
    .filter(Boolean)
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const select = el('select');
  select.setAttribute('aria-label', `State of ${String(i.identifier ?? 'issue')}`);
  const options = states.length > 0 ? states : [i.state ?? { id: '', name: 'Unknown' }];
  select.append(
    ...options.map((s) => {
      const option = el('option', '', String(s.name ?? ''));
      option.value = String(s.id ?? '');
      return option;
    }),
  );
  select.value = String(i.state?.id ?? '');
  select.disabled = states.length === 0;
  select.addEventListener('change', () => void move(i, select.value, select));
  li.append(dot, name, select);
  const date = due(i);
  const sub = el(
    'span',
    'sub',
    Number.isFinite(date) ? `Due ${dayFormat.format(date)}` : String(i.state?.name ?? ''),
  );
  if (Number.isFinite(date) && date < today()) sub.classList.add('late');
  li.append(sub);
  return li;
}

function renderIssues() {
  const view = document.getElementById('view-issues');
  if (issues.length === 0)
    return view.replaceChildren(el('p', 'msg', 'Nothing assigned to you. Nice.'));
  view.replaceChildren(
    ...GROUPS.map(([priority, label]) => {
      const mine = issues
        .filter((i) => (Number(i.priority) || 0) === priority)
        .sort((a, b) => due(a) - due(b));
      if (mine.length === 0) return '';
      const section = el('section', 'group');
      const h3 = el('h3', '', `${label} · ${mine.length}`);
      const meter = el('span', 'meter');
      const fill = el('span');
      fill.style.width = `${((mine.length / issues.length) * 100).toFixed(1)}%`;
      meter.append(fill);
      h3.append(meter);
      const ul = el('ul');
      ul.append(...mine.map(issueRow));
      section.append(h3, ul);
      return section;
    }),
  );
}

function burnUp(scope, done) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const w = 300;
  const h = 70;
  const n = Math.max(scope.length, done.length, 2);
  const max = Math.max(...scope, ...done, 1);
  const path = (values) =>
    values
      .map(
        (v, i) =>
          `${i ? 'L' : 'M'}${((i / (n - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 6)).toFixed(1)}`,
      )
      .join(' ');
  const make = (cls, d) => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('class', cls);
    p.setAttribute('d', d);
    return p;
  };
  const doneLine = path(done);
  const lastX = (((done.length || 1) - 1) / (n - 1)) * w;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Burn-up: ${done.at(-1) ?? 0} of ${scope.at(-1) ?? 0} done so far`,
  );
  svg.append(
    make('done-area', done.length > 0 ? `${doneLine} L${lastX.toFixed(1)},${h} L0,${h} Z` : ''),
    make('scope', path(scope)),
    make('done', doneLine),
  );
  return svg;
}

function renderCycles() {
  const view = document.getElementById('view-cycles');
  const active = teams.filter((t) => t.activeCycle);
  if (active.length === 0)
    return view.replaceChildren(el('p', 'msg', 'None of your teams has an active cycle.'));
  view.replaceChildren(
    ...active.map((t) => {
      const c = t.activeCycle;
      const box = el('section', 'cycle');
      const title = c.name
        ? `${String(c.name)} (cycle ${String(c.number ?? '')})`
        : `Cycle ${String(c.number ?? '')}`;
      const progress = Math.min(Math.max(Number(c.progress) || 0, 0), 1);
      const left = Math.ceil((Date.parse(c.endsAt) - Date.now()) / 86400000);
      const head = el('div', 'name', `${String(t.key ?? '')} · ${title}`);
      const mine = issues.filter((i) => i.cycle?.id === c.id).length;
      const meta = el(
        'div',
        'msg',
        `${Math.round(progress * 100)}% done · ${Number.isFinite(left) ? `${Math.max(left, 0)} days left` : 'no end date'} · ${mine} of your open issues`,
      );
      const meter = el('div', 'meter');
      meter.setAttribute('role', 'progressbar');
      meter.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
      meter.setAttribute('aria-label', `${title} progress`);
      const fill = el('span');
      fill.style.width = `${(progress * 100).toFixed(1)}%`;
      meter.append(fill);
      const nums = (a) => (Array.isArray(a) ? a.map((v) => Number(v) || 0) : []);
      box.append(head, meter, meta, burnUp(nums(c.scopeHistory), nums(c.completedScopeHistory)));
      return box;
    }),
  );
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-issues').hidden = tab !== 'issues';
  document.getElementById('view-cycles').hidden = tab !== 'cycles';
  document.getElementById('count').textContent = `${issues.length} open`;
  renderIssues();
  renderCycles();
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  try {
    const data = await gql(QUERY, {});
    const pick = (conn) => (Array.isArray(conn?.nodes) ? conn.nodes : []).filter(Boolean);
    issues = pick(data.viewer?.assignedIssues);
    teams = pick(data.viewer?.teams);
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'issues';
    render();
  });

dash.refresh(300, load);
dash.onProps(load);
