// Your Plain support inbox every 5 minutes in one GraphQL call: Todo threads by label and by
// assignee, waiting times, a label filter, and assigning a thread to a teammate from the pane.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://core-api.uk.plain.com/graphql/v1';
const PRIORITY = ['Urgent', 'High', 'Normal', 'Low'];
const TABS = ['threads', 'labels', 'people'];
const ID = /^[a-z]+_[A-Za-z0-9]{10,40}$/u;
const QUERY = `query inbox($first: Int) {
  threads(filters: { statuses: [TODO] }, sortBy: { field: STATUS_CHANGED_AT, direction: ASC }, first: $first) {
    totalCount
    edges { node {
      id title previewText priority
      statusChangedAt { iso8601 }
      customer { fullName email { email } }
      assignedTo { __typename ... on User { id fullName } ... on MachineUser { id fullName } }
      labels { labelType { id name } }
    } }
  }
  users(filters: { isAssignableToThread: true }, first: 100) { edges { node { id fullName } } }
  labelTypes(filters: { isArchived: false }, first: 100) { edges { node { id name } } }
}`;
const ASSIGN = `mutation assign($input: AssignThreadInput!) {
  assignThread(input: $input) { thread { id } error { message } }
}`;
let tab = 'threads';
let view = null;
let label = '';

class Answer extends Error {}

async function gql(query, variables, operationName) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: {
      authorization: 'Bearer {{secrets.PLAIN_KEY}}',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query, variables, operationName }),
  });
  if (!res.ok)
    throw new Answer(
      `Plain answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
    );
  /** @type {any} */
  const body = await res.json();
  if (Array.isArray(body?.errors) && body.errors.length)
    throw new Answer(`Plain said: ${String(body.errors[0]?.message ?? 'error')}`);
  return body?.data;
}

const nodes = (conn) =>
  (Array.isArray(conn?.edges) ? conn.edges : []).map((e) => e?.node).filter(Boolean);

function wait(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '–';
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h`;
  return `${String(Math.floor(s / 86400))} d`;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

async function load() {
  try {
    const data = await gql(QUERY, { first: 100 }, 'inbox');
    view = {
      total: Number(data?.threads?.totalCount) || 0,
      threads: nodes(data?.threads),
      users: nodes(data?.users).sort((a, b) =>
        String(a.fullName).localeCompare(String(b.fullName)),
      ),
      labels: nodes(data?.labelTypes),
    };
    const select = /** @type {HTMLSelectElement} */ ($('filter'));
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'All labels';
    select.replaceChildren(
      all,
      ...view.labels.map((l) => {
        const o = document.createElement('option');
        o.value = String(l.id);
        o.textContent = String(l.name || 'Label');
        return o;
      }),
    );
    if (!view.labels.some((l) => l.id === label)) label = '';
    select.value = label;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Plain (${String(err?.code ?? 'error')}).`;
  }
}

function barRows(groups, total) {
  const top = Math.max(1, ...groups.map((g) => g.n));
  return groups.map((g) => {
    const li = document.createElement('li');
    const fill = span('fill', '');
    fill.style.width = `${String(Math.max(g.n ? 2 : 0, (g.n / top) * 100))}%`;
    li.append(
      span('main', g.name),
      span('amount', String(g.n)),
      fill,
      span(
        'meta',
        `${String(Math.round((g.n / Math.max(1, total)) * 100))}% of loaded threads · longest wait ${g.wait}`,
      ),
    );
    return li;
  });
}

function group(threads, keyOf) {
  const map = new Map();
  for (const t of threads)
    for (const name of keyOf(t)) {
      const g = map.get(name) ?? { name, n: 0, oldest: Infinity };
      g.n += 1;
      g.oldest = Math.min(g.oldest, Date.parse(t.statusChangedAt?.iso8601) || Infinity);
      map.set(name, g);
    }
  return [...map.values()]
    .sort((a, b) => b.n - a.n)
    .map((g) => ({
      ...g,
      wait: Number.isFinite(g.oldest) ? wait(new Date(g.oldest).toISOString()) : '–',
    }));
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  $('filter').hidden = tab !== 'threads';
  if (!view) return;
  const { total, threads, users } = view;
  $('count').textContent = threads.length < total ? `oldest ${String(threads.length)} loaded` : '';
  $('todo').textContent = new Intl.NumberFormat().format(total);
  $('free').textContent = String(threads.filter((t) => !t.assignedTo?.fullName).length);
  $('hot').textContent = String(threads.filter((t) => t.priority <= 1).length);
  $('oldest').textContent = threads[0] ? wait(threads[0].statusChangedAt?.iso8601) : '–';

  let rows;
  if (tab === 'labels') {
    rows = barRows(
      group(threads, (t) => {
        const names = (Array.isArray(t.labels) ? t.labels : [])
          .map((l) => String(l?.labelType?.name ?? ''))
          .filter(Boolean);
        return names.length ? names : ['No label'];
      }),
      threads.length,
    );
  } else if (tab === 'people') {
    rows = barRows(
      group(threads, (t) => [
        t.assignedTo?.fullName ? String(t.assignedTo.fullName) : 'Unassigned',
      ]),
      threads.length,
    );
  } else {
    rows = threads
      .filter((t) => !label || (t.labels ?? []).some((l) => l?.labelType?.id === label))
      .slice(0, 100)
      .map((t) => threadRow(t, users));
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = label ? 'No Todo threads with this label.' : 'Inbox zero. Nothing waiting.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  note.textContent = `Todo threads, longest waiting first · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function threadRow(t, users) {
  const li = document.createElement('li');
  const who = t.customer?.fullName || t.customer?.email?.email || 'Customer';
  const labels = (t.labels ?? []).map((l) => String(l?.labelType?.name ?? '')).filter(Boolean);
  const meta = span('meta', [String(who), ...labels].join(' · '));
  if (t.priority <= 1) meta.prepend(span('tag', PRIORITY[t.priority]), ' ');
  li.append(
    span('main', String(t.title || t.previewText || 'Untitled thread')),
    span('amount', wait(t.statusChangedAt?.iso8601)),
    meta,
  );
  if (!ID.test(String(t.id)) || users.length === 0) return li;
  const act = document.createElement('div');
  act.className = 'act';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Assignee for ${String(t.title || 'thread')}`);
  const current = String(t.assignedTo?.id ?? '');
  if (!current) {
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Unassigned';
    select.append(none);
  }
  for (const u of users) {
    const o = document.createElement('option');
    o.value = String(u.id);
    o.textContent = String(u.fullName || 'Teammate');
    o.selected = u.id === current;
    select.append(o);
  }
  if (current && !users.some((u) => u.id === current)) {
    const o = document.createElement('option');
    o.value = current;
    o.textContent = String(t.assignedTo?.fullName || 'Someone else');
    o.selected = true;
    select.prepend(o);
  }
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'small go';
  go.textContent = 'Assign';
  go.disabled = true;
  select.addEventListener('change', () => {
    go.disabled = !select.value || select.value === current;
  });
  go.addEventListener('click', () => void assign(t, select.value, go));
  act.append(select, go);
  li.append(act);
  return li;
}

async function assign(t, userId, b) {
  if (!ID.test(String(t.id)) || !view?.users.some((u) => u.id === userId)) return;
  b.disabled = true;
  b.textContent = 'Assigning…';
  try {
    const data = await gql(ASSIGN, { input: { threadId: t.id, userId } }, 'assign');
    const error = data?.assignThread?.error;
    if (error) throw new Answer(`Plain said: ${String(error.message ?? 'could not assign')}`);
    const user = view.users.find((u) => u.id === userId);
    await load();
    note.textContent = `Assigned to ${String(user?.fullName ?? 'teammate')}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Plain (${String(err?.code ?? 'error')}).`;
    b.disabled = false;
    b.textContent = 'Assign';
  }
}

$('filter').addEventListener('change', () => {
  label = /** @type {HTMLSelectElement} */ ($('filter')).value;
  render();
});

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(300, load);
