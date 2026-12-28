// A monday.com board to work in: items by group or by status, a status menu on every item
// (change_simple_column_value) and a form to add an item to a group (create_item).
const API = 'https://api.monday.com/v2';
const HEADERS = {
  authorization: '{{secrets.MONDAY_TOKEN}}',
  'content-type': 'application/json',
  'api-version': '2026-10',
};
const BOARDS = '{ boards(limit: 25, state: active) { id name items_count } }';
const BOARD = `query ($ids: [ID!]) { boards(ids: $ids) {
  id name groups { id title color position }
  columns(types: [status]) { id title settings }
  items_page(limit: 200) { cursor items { id name updated_at group { id }
    column_values(types: [status]) { id text ... on StatusValue { label index is_done label_style { color } } } } }
} }`;
const SET = `mutation ($b: ID!, $i: ID!, $c: String!, $v: String) {
  change_simple_column_value(board_id: $b, item_id: $i, column_id: $c, value: $v) { id }
}`;
const ADD = `mutation ($b: ID!, $g: String, $n: String!) {
  create_item(board_id: $b, group_id: $g, item_name: $n) { id }
}`;

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const addForm = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('item-name'));
const groupSelect = /** @type {HTMLSelectElement} */ (document.getElementById('item-group'));

let board = null;
let columnId = '';
let labels = [];
let tab = 'groups';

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

const safeColor = (c) => (/^#[0-9a-f]{3,8}$/iu.test(String(c ?? '')) ? String(c) : '#c3c8d0');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

async function gql(query, variables) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('monday.com did not accept the token. Check it in settings.');
  const data = /** @type {any} */ (await res.json());
  if (Array.isArray(data.errors) && data.errors.length > 0)
    throw new Error(`monday.com: ${String(data.errors[0]?.message ?? 'the query failed')}`);
  if (data.error_message) throw new Error(`monday.com: ${String(data.error_message)}`);
  if (!res.ok) throw new Error(`monday.com answered ${res.status}.`);
  return data.data ?? {};
}

function why(err) {
  dash.log('monday.com call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your monday.com API token in settings.';
  return err.code ? `Could not reach monday.com (${String(err.code)}).` : String(err.message);
}

/** Status labels from the column settings: an array of { id, label, hex } or an { id: label } map. */
function readLabels(settings) {
  let s = settings;
  if (typeof s === 'string') {
    try {
      s = JSON.parse(s);
    } catch {
      s = {};
    }
  }
  const raw = s?.labels;
  if (Array.isArray(raw))
    return raw
      .filter((l) => l && !l.is_deactivated && String(l.label ?? '') !== '')
      .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
      .map((l) => ({
        id: String(l.id ?? l.index),
        label: String(l.label),
        color: safeColor(l.hex),
      }));
  if (raw && typeof raw === 'object')
    return Object.entries(raw)
      .filter(([, label]) => String(label ?? '') !== '')
      .map(([id, label]) => ({ id, label: String(label), color: '#c3c8d0' }));
  return [];
}

function statusOf(item) {
  return (item.column_values ?? []).find((v) => v?.id === columnId) ?? null;
}

async function setStatus(item, value, select) {
  select.disabled = true;
  try {
    await gql(SET, { b: String(board.id), i: String(item.id), c: columnId, v: value });
    show(`Moved “${String(item.name ?? '')}”.`);
    await load(true);
  } catch (err) {
    select.disabled = false;
    show(why(err));
  }
}

function itemRow(item, subText) {
  const li = el('li');
  const status = statusOf(item);
  const dot = el('span', 'dot');
  dot.style.background = safeColor(status?.label_style?.color);
  const select = el('select');
  select.setAttribute('aria-label', `Status of ${String(item.name ?? 'item')}`);
  const current = String(status?.index ?? '');
  const options =
    labels.length > 0 ? labels : [{ id: current, label: String(status?.label ?? '') }];
  select.append(...options.map((l) => option(l.label || 'No status', l.id)));
  if (!options.some((l) => l.id === current)) select.prepend(option('No status', ''));
  select.value = current;
  select.disabled = labels.length === 0;
  select.addEventListener('change', () => void setStatus(item, select.value, select));
  li.append(dot, el('span', 'name', String(item.name ?? '')), select, el('span', 'sub', subText));
  return li;
}

function section(label, color, items, sub) {
  const box = el('section');
  const h3 = el('h3');
  const dot = el('span', 'dot');
  dot.style.background = color;
  const meter = el('span', 'meter');
  const fill = el('span');
  const total = board.items_page?.items?.length || 1;
  fill.style.width = `${((items.length / total) * 100).toFixed(1)}%`;
  meter.append(fill);
  h3.append(dot, `${label} · ${items.length}`, meter);
  const ul = el('ul');
  ul.append(...items.map((i) => itemRow(i, sub(i))));
  box.append(h3, ul);
  return box;
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  const items = (board.items_page?.items ?? []).filter(Boolean);
  const groups = (board.groups ?? []).filter(Boolean);
  const updated = (i) => (i.updated_at ? `Updated ${ago(Date.parse(i.updated_at))}` : '');
  if (items.length === 0)
    return body.replaceChildren(el('p', 'msg', 'This board has no items yet.'));
  if (tab === 'groups') {
    body.replaceChildren(
      ...groups
        .map((g) => [g, items.filter((i) => i.group?.id === g.id)])
        .filter(([, list]) => list.length > 0)
        .map(([g, list]) => section(String(g.title ?? ''), safeColor(g.color), list, updated)),
    );
  } else {
    const byLabel = new Map();
    for (const i of items) {
      const s = statusOf(i);
      const key = String(s?.label ?? '') || 'No status';
      if (!byLabel.has(key))
        byLabel.set(key, {
          color: safeColor(s?.label_style?.color),
          done: s?.is_done === true,
          list: [],
        });
      byLabel.get(key).list.push(i);
    }
    const groupName = (i) => String(groups.find((g) => g.id === i.group?.id)?.title ?? '');
    body.replaceChildren(
      ...[...byLabel.entries()]
        .sort((a, b) => Number(a[1].done) - Number(b[1].done))
        .map(([label, v]) => section(label, v.color, v.list, groupName)),
    );
  }
}

function boardList(boards) {
  title.textContent = 'Your boards';
  count.textContent = String(boards.length);
  addForm.hidden = true;
  const ul = el('ul');
  ul.append(
    ...boards.map((b) => {
      const li = el('li');
      const sub = el('span', 'sub');
      sub.append('Board ID ', el('span', 'id', String(b.id ?? '')));
      li.append(
        el('span', 'dot'),
        el('span', 'name', String(b.name ?? '')),
        el('span', 'side', `${Number(b.items_count) || 0} items`),
        sub,
      );
      return li;
    }),
  );
  body.replaceChildren(ul);
  show('Copy a board ID into the settings.');
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  const boardId = String(dash.props.boardId ?? '').trim();
  try {
    if (!/^\d+$/u.test(boardId)) {
      const data = await gql(BOARDS, {});
      return boardList((Array.isArray(data.boards) ? data.boards : []).filter(Boolean));
    }
    const data = await gql(BOARD, { ids: [boardId] });
    board = data.boards?.[0] ?? null;
    if (!board) return show('monday.com found no board with that ID.');
    const columns = (board.columns ?? []).filter(Boolean);
    const wanted = String(dash.props.statusColumn ?? '').trim();
    const column = columns.find((c) => c.id === wanted) ?? columns[0];
    columnId = String(column?.id ?? '');
    labels = readLabels(column?.settings);
    const items = board.items_page?.items ?? [];
    title.textContent = String(board.name ?? 'Board');
    count.textContent = `${items.length}${board.items_page?.cursor ? '+' : ''} items${column ? ` · ${String(column.title ?? '')}` : ''}`;
    const chosen = groupSelect.value;
    groupSelect.replaceChildren(
      ...(board.groups ?? [])
        .filter(Boolean)
        .map((g) => option(String(g.title ?? ''), String(g.id))),
    );
    if (chosen) groupSelect.value = chosen;
    addForm.hidden = false;
    if (!column) show('This board has no status column, so items can’t be moved.');
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'groups';
    if (board) render();
  });

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name || !board) return;
  const button = /** @type {HTMLButtonElement} */ (addForm.querySelector('button'));
  button.disabled = true;
  try {
    await gql(ADD, { b: String(board.id), g: groupSelect.value || null, n: name });
    nameInput.value = '';
    show(`Added “${name}”.`);
    await load(true);
  } catch (err) {
    show(why(err));
  }
  button.disabled = false;
});

dash.refresh(300, load);
dash.onProps(load);
