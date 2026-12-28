// A GitHub Projects (v2) board every 5 minutes: one column per option of the Status field, with
// each item's title, repository and number, and assignees. One GraphQL call per read.
const API = 'https://api.github.com/graphql';
const HEADERS = {
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
  'content-type': 'application/json',
};
const PROJECT = `fragment P on ProjectV2 {
  id title number
  field(name: $field) { ... on ProjectV2SingleSelectField { id name options { id name color } } }
  items(first: 100) { totalCount nodes { id isArchived
    fieldValueByName(name: $field) { ... on ProjectV2ItemFieldSingleSelectValue { name optionId } }
    content { __typename
      ... on Issue { title number state repository { name } assignees(first: 5) { nodes { login } } }
      ... on PullRequest { title number state repository { name } assignees(first: 5) { nodes { login } } }
      ... on DraftIssue { title assignees(first: 5) { nodes { login } } }
    } } }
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

const board = document.getElementById('board');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');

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

/** Builds the query for "your" projects or another user's or organization's, by number or latest. */
function query(owner, number) {
  const pick =
    number > 0
      ? 'projectV2(number: $number) { ...P }'
      : 'projectsV2(first: 1, query: "is:open", orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ...P } }';
  const vars = ['$field: String!'];
  if (number > 0) vars.push('$number: Int!');
  if (owner) vars.push('$owner: String!');
  const root = owner
    ? `repositoryOwner(login: $owner) { ... on User { ${pick} } ... on Organization { ${pick} } }`
    : `viewer { ${pick} }`;
  return `query (${vars.join(', ')}) { ${root} }\n${PROJECT}`;
}

function card(item) {
  const li = el('li', 'card');
  const c = item.content ?? {};
  const name = el('span', 'name', String(c.title ?? 'Untitled'));
  name.dataset.dashPrivate = '';
  li.append(name);
  const where =
    c.__typename === 'DraftIssue'
      ? 'Draft'
      : `${String(c.repository?.name ?? '')} #${String(c.number ?? '')}`;
  const people = (c.assignees?.nodes ?? []).map((a) => String(a?.login ?? '')).filter(Boolean);
  const sub = el('span', 'sub', people.length ? `${where} · ${people.join(', ')}` : where);
  sub.dataset.dashPrivate = '';
  li.append(sub);
  if (c.state === 'CLOSED' || c.state === 'MERGED') li.classList.add('closed');
  return li;
}

async function load() {
  msg.hidden = true;
  const owner = String(dash.props.owner ?? '').trim();
  const number = Math.max(Math.trunc(Number(dash.props.number) || 0), 0);
  const field = String(dash.props.field ?? '').trim() || 'Status';
  try {
    const variables = { field, ...(number > 0 ? { number } : {}), ...(owner ? { owner } : {}) };
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ query: query(owner, number), variables }),
    });
    if (res.status === 401 || res.status === 403)
      return show('GitHub did not accept the token. It needs the read:project scope.');
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0)
      return show(`GitHub: ${String(data.errors[0]?.message ?? 'the query failed')}`);
    if (!res.ok) return show(`GitHub answered ${res.status}.`);
    const root = data.data?.viewer ?? data.data?.repositoryOwner ?? {};
    const project = root.projectV2 ?? root.projectsV2?.nodes?.[0];
    if (!project) return show('No open project found. Set the owner and number in settings.');
    const items = (project.items?.nodes ?? []).filter((i) => i && !i.isArchived);
    const options = (project.field?.options ?? []).filter(Boolean);
    title.textContent = `${String(project.title ?? 'Project')} #${String(project.number ?? '')}`;
    count.textContent = `${Number(project.items?.totalCount) || items.length} items`;
    if (!project.field) show(`This project has no single select field called “${field}”.`);
    const columns = [
      ...options.map((o) => ({ id: o.id, name: String(o.name ?? ''), color: COLORS[o.color] })),
      { id: null, name: `No ${field}`, color: '#d5d9df' },
    ];
    board.replaceChildren(
      ...columns
        .map((col) => [col, items.filter((i) => (i.fieldValueByName?.optionId ?? null) === col.id)])
        .filter(([col, list]) => col.id !== null || list.length > 0)
        .map(([col, list]) => {
          const box = el('section', 'column');
          const head = el('h3');
          const dot = el('span', 'dot');
          dot.style.background = col.color ?? '#a8b0bc';
          head.append(dot, `${col.name} · ${list.length}`);
          const ul = el('ul');
          ul.append(...list.map(card));
          box.append(head, ul);
          return box;
        }),
    );
  } catch (err) {
    dash.log('GitHub call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your GitHub token in settings.');
    show(`Could not reach GitHub (${String(err.code ?? 'error')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
