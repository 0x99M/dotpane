// A GitHub Projects (v2) board to work in: a column per status with counts and shares, a filter
// by assignee or item type, and a menu on each card that moves it to another column
// (updateProjectV2ItemFieldValue). One GraphQL call every 5 minutes; moves update in place.
const API = 'https://api.github.com/graphql';
const HEADERS = {
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
  'content-type': 'application/json',
};
const PROJECT = `fragment P on ProjectV2 {
  id title number
  field(name: $field) { ... on ProjectV2SingleSelectField { id name options { id name color } } }
  items(first: 100) { totalCount nodes { id isArchived updatedAt
    fieldValueByName(name: $field) { ... on ProjectV2ItemFieldSingleSelectValue { name optionId } }
    content { __typename
      ... on Issue { title number state repository { name } assignees(first: 5) { nodes { login } } }
      ... on PullRequest { title number state isDraft repository { name } assignees(first: 5) { nodes { login } } }
      ... on DraftIssue { title assignees(first: 5) { nodes { login } } }
    } } }
}`;
const MOVE = `mutation ($p: ID!, $i: ID!, $f: ID!, $o: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $p, itemId: $i, fieldId: $f, value: { singleSelectOptionId: $o } }) {
    projectV2Item { id }
  }
}`;
const COLORS = {
  GRAY: '#a8b0bc',
  BLUE: '#6d9bff',
  GREEN: '#8fbf14',
  YELLOW: '#e3b341',
  ORANGE: '#f08c3a',
  RED: '#e5534b',
  PINK: '#e275ad',
  PURPLE: '#a371f7',
};
const KINDS = { Issue: 'Issue', PullRequest: 'Pull request', DraftIssue: 'Draft' };

const board = document.getElementById('board');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');
const who = /** @type {HTMLSelectElement} */ (document.getElementById('who'));
const kind = /** @type {HTMLSelectElement} */ (document.getElementById('kind'));

let project = null;
let me = '';
let items = [];
let fieldName = 'Status';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(text, value) {
  const o = el('option', '', text);
  o.value = value;
  return o;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function query(owner, number) {
  const pick =
    number > 0
      ? 'projectV2(number: $number) { ...P }'
      : 'projectsV2(first: 1, query: "is:open", orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ...P } }';
  const vars = ['$field: String!'];
  if (number > 0) vars.push('$number: Int!');
  if (owner) vars.push('$owner: String!');
  const root = owner
    ? `viewer { login } repositoryOwner(login: $owner) { ... on User { ${pick} } ... on Organization { ${pick} } }`
    : `viewer { login ${pick} }`;
  return `query (${vars.join(', ')}) { ${root} }\n${PROJECT}`;
}

async function gql(text, variables) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query: text, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('GitHub did not accept the token. It needs the project scope.');
  const data = /** @type {any} */ (await res.json());
  if (Array.isArray(data.errors) && data.errors.length > 0)
    throw new Error(`GitHub: ${String(data.errors[0]?.message ?? 'the query failed')}`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return data.data ?? {};
}

function why(err) {
  dash.log('GitHub call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your GitHub token in settings.';
  return err.code ? `Could not reach GitHub (${String(err.code)}).` : String(err.message);
}

const people = (item) =>
  (item.content?.assignees?.nodes ?? []).map((a) => String(a?.login ?? '')).filter(Boolean);

async function move(item, optionId, select) {
  const o = project.field.options.find((x) => x.id === optionId);
  select.disabled = true;
  try {
    await gql(MOVE, {
      p: String(project.id),
      i: String(item.id),
      f: String(project.field.id),
      o: optionId,
    });
    item.fieldValueByName = { name: o?.name ?? '', optionId };
    show(`Moved “${String(item.content?.title ?? 'item')}” to ${String(o?.name ?? 'the column')}.`);
    render();
  } catch (err) {
    select.disabled = false;
    select.value = String(item.fieldValueByName?.optionId ?? '');
    show(why(err));
  }
}

function card(item, options) {
  const li = el('li', 'card');
  const c = item.content ?? {};
  const name = el('span', 'name', String(c.title ?? 'Untitled'));
  name.dataset.dashPrivate = '';
  li.append(name);
  const where =
    c.__typename === 'DraftIssue'
      ? 'Draft'
      : `${String(c.repository?.name ?? '')} #${String(c.number ?? '')}`;
  const names = people(item);
  const sub = el('span', 'sub', names.length ? `${where} · ${names.join(', ')}` : where);
  sub.dataset.dashPrivate = '';
  li.append(sub);
  if (c.state === 'CLOSED' || c.state === 'MERGED') li.classList.add('closed');
  if (options.length > 0) {
    const select = el('select');
    select.setAttribute('aria-label', `Move ${String(c.title ?? 'item')}`);
    if (!item.fieldValueByName?.optionId) select.append(option(`No ${fieldName}`, ''));
    select.append(...options.map((o) => option(String(o.name ?? ''), String(o.id))));
    select.value = String(item.fieldValueByName?.optionId ?? '');
    select.addEventListener('change', () => {
      if (select.value) void move(item, select.value, select);
    });
    li.append(select);
  }
  return li;
}

function filtered() {
  return items.filter((i) => {
    if (kind.value && i.content?.__typename !== kind.value) return false;
    if (who.value === '@none') return people(i).length === 0;
    if (who.value) return people(i).includes(who.value);
    return true;
  });
}

function render() {
  const options = (project.field?.options ?? []).filter(Boolean);
  const list = filtered();
  count.textContent =
    list.length === items.length ? `${items.length} items` : `${list.length} of ${items.length}`;
  const columns = [
    ...options.map((o) => ({ id: o.id, name: String(o.name ?? ''), color: COLORS[o.color] })),
    { id: null, name: `No ${fieldName}`, color: '#d5d9df' },
  ];
  board.replaceChildren(
    ...columns
      .map((col) => [col, list.filter((i) => (i.fieldValueByName?.optionId ?? null) === col.id)])
      .filter(([col, l]) => col.id !== null || l.length > 0)
      .map(([col, l]) => {
        const box = el('section', 'column');
        const head = el('h3');
        const dot = el('span', 'dot');
        dot.style.background = col.color ?? '#a8b0bc';
        const meter = el('span', 'meter');
        const fill = el('span');
        fill.style.width = `${((l.length / Math.max(list.length, 1)) * 100).toFixed(1)}%`;
        meter.append(fill);
        head.append(dot, `${col.name} · ${l.length}`, meter);
        const ul = el('ul');
        ul.append(...l.map((i) => card(i, options)));
        box.append(head, ul);
        return box;
      }),
  );
}

function fillPeople() {
  const chosen = who.value;
  const names = [...new Set(items.flatMap(people))].sort((a, b) => a.localeCompare(b));
  who.replaceChildren(
    option('Everyone', ''),
    ...(me ? [option(`Me (${me})`, me)] : []),
    option('Unassigned', '@none'),
    ...names.filter((n) => n !== me).map((n) => option(n, n)),
  );
  who.value = chosen;
  if (who.value !== chosen) who.value = '';
}

async function load() {
  msg.hidden = true;
  const owner = String(dash.props.owner ?? '').trim();
  const number = Math.max(Math.trunc(Number(dash.props.number) || 0), 0);
  fieldName = String(dash.props.field ?? '').trim() || 'Status';
  try {
    const data = await gql(query(owner, number), {
      field: fieldName,
      ...(number > 0 ? { number } : {}),
      ...(owner ? { owner } : {}),
    });
    me = String(data.viewer?.login ?? '');
    const root = owner ? (data.repositoryOwner ?? {}) : (data.viewer ?? {});
    project = root.projectV2 ?? root.projectsV2?.nodes?.[0] ?? null;
    if (!project) return show('No open project found. Set the owner and number in settings.');
    items = (project.items?.nodes ?? []).filter((i) => i && !i.isArchived);
    title.textContent = `${String(project.title ?? 'Project')} #${String(project.number ?? '')}`;
    if (!project.field) show(`This project has no single select field called “${fieldName}”.`);
    fillPeople();
    render();
  } catch (err) {
    show(why(err));
  }
}

who.addEventListener('change', () => project && render());
kind.addEventListener('change', () => project && render());
for (const [value, label] of Object.entries(KINDS)) kind.append(option(label, value));
dash.refresh(300, load);
dash.onProps(load);
