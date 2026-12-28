// The items of a monday.com board grouped by status, refreshed every 5 minutes, with a bar that
// shows how the board splits across statuses. With no board set it lists your boards and IDs.
const API = 'https://api.monday.com/v2';
const HEADERS = {
  authorization: '{{secrets.MONDAY_TOKEN}}',
  'content-type': 'application/json',
  'api-version': '2026-10',
};
const BOARDS = '{ boards(limit: 25, state: active) { id name items_count } }';
const BOARD = `query ($ids: [ID!]) { boards(ids: $ids) {
  id name columns(types: [status]) { id title }
  items_page(limit: 100) { cursor items { id name group { id title }
    column_values(types: [status]) { id text ... on StatusValue { label index is_done label_style { color } } } } }
} }`;

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');
const split = document.getElementById('split');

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

function boardList(boards) {
  title.textContent = 'Your boards';
  count.textContent = String(boards.length);
  split.hidden = true;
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

async function load() {
  msg.hidden = true;
  const boardId = String(dash.props.boardId ?? '').trim();
  try {
    if (!/^\d+$/u.test(boardId)) {
      const data = await gql(BOARDS, {});
      return boardList((Array.isArray(data.boards) ? data.boards : []).filter(Boolean));
    }
    const data = await gql(BOARD, { ids: [boardId] });
    const board = data.boards?.[0];
    if (!board) return show('monday.com found no board with that ID.');
    const columnId = String(dash.props.statusColumn ?? '').trim() || board.columns?.[0]?.id;
    const items = (Array.isArray(board.items_page?.items) ? board.items_page.items : []).filter(
      Boolean,
    );
    title.textContent = String(board.name ?? 'Board');
    count.textContent = `${items.length}${board.items_page?.cursor ? '+' : ''} items`;
    if (items.length === 0) {
      body.replaceChildren();
      split.hidden = true;
      return show('This board has no items yet.');
    }
    /** @type {Map<string, { label: string, color: string, done: boolean, items: any[] }>} */
    const groups = new Map();
    for (const item of items) {
      const value = (item.column_values ?? []).find((v) => v?.id === columnId);
      const label = String(value?.label ?? value?.text ?? '') || 'No status';
      if (!groups.has(label))
        groups.set(label, {
          label,
          color: safeColor(value?.label_style?.color),
          done: value?.is_done === true,
          items: [],
        });
      groups.get(label).items.push(item);
    }
    const ordered = [...groups.values()].sort((a, b) => Number(a.done) - Number(b.done));
    split.hidden = false;
    split.setAttribute(
      'aria-label',
      ordered.map((g) => `${g.label}: ${g.items.length}`).join(', '),
    );
    split.replaceChildren(
      ...ordered.map((g) => {
        const part = el('span');
        part.style.flexGrow = String(g.items.length);
        part.style.background = g.color;
        part.title = `${g.label}: ${g.items.length}`;
        return part;
      }),
    );
    body.replaceChildren(
      ...ordered.map((g) => {
        const section = el('section');
        const h3 = el('h3');
        const dot = el('span', 'dot');
        dot.style.background = g.color;
        h3.append(dot, `${g.label} · ${g.items.length}`);
        const ul = el('ul');
        ul.append(
          ...g.items.map((i) => {
            const li = el('li', 'item');
            li.append(
              el('span'),
              el('span', 'name', String(i.name ?? '')),
              el('span', 'side', String(i.group?.title ?? '')),
            );
            return li;
          }),
        );
        section.append(h3, ul);
        return section;
      }),
    );
  } catch (err) {
    dash.log('monday.com call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your monday.com API token in settings.');
    show(err.code ? `Could not reach monday.com (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
