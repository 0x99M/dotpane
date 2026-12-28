// Shows the rows of a Coda table every 5 minutes as a small grid. With no doc set it lists the
// docs the token can open, and with no table set the doc's tables, each with the ID to copy.
const API = 'https://coda.io/apis/v1';
const HEADERS = { authorization: 'Bearer {{secrets.CODA_TOKEN}}' };

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

/** Turns a cell value from valueFormat=simpleWithArrays into short text. */
function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? '✓' : '–';
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString() : '';
  if (Array.isArray(value)) return value.map(cell).filter(Boolean).join(', ');
  if (typeof value === 'string') return value.replace(/^```|```$/gu, '');
  return '';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (res.status === 401 || res.status === 403)
    throw new Error('Coda did not accept the token. Check it in settings.');
  if (res.status === 404) throw new Error('Coda could not find that doc or table. Check settings.');
  if (!res.ok) throw new Error(`Coda answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function pickList(items, kind) {
  title.textContent = kind === 'doc' ? 'Your Coda docs' : 'Tables in this doc';
  count.textContent = `${items.length}`;
  const ul = el('ul');
  ul.append(
    ...items.map((item) => {
      const li = el('li');
      const sub = el('span', 'sub');
      sub.append(`${kind === 'doc' ? 'Doc ID' : 'ID'} `, el('span', 'id', String(item.id ?? '')));
      li.append(el('span', 'dot'), el('span', 'name', String(item.name ?? '')), el('span', 'side'));
      if (kind === 'table' && item.tableType === 'view') li.lastChild.textContent = 'view';
      li.append(sub);
      return li;
    }),
  );
  body.replaceChildren(ul);
  show(
    kind === 'doc'
      ? 'Copy a doc ID into the settings to pick a doc.'
      : 'Copy a table name or ID into the settings.',
  );
}

async function load() {
  msg.hidden = true;
  const docId = String(dash.props.docId ?? '').trim();
  const table = String(dash.props.table ?? '').trim();
  const columns = Math.min(Math.max(Number(dash.props.columns) || 3, 1), 8);
  const limit = Math.min(Math.max(Number(dash.props.limit) || 25, 1), 100);
  try {
    if (!docId) {
      const data = await get('/docs?limit=25');
      return pickList(Array.isArray(data.items) ? data.items : [], 'doc');
    }
    const doc = encodeURIComponent(docId);
    if (!table) {
      const data = await get(`/docs/${doc}/tables?limit=50`);
      return pickList(Array.isArray(data.items) ? data.items : [], 'table');
    }
    const data = await get(
      `/docs/${doc}/tables/${encodeURIComponent(table)}/rows?useColumnNames=true&valueFormat=simpleWithArrays&sortBy=natural&limit=${limit}`,
    );
    const rows = (Array.isArray(data.items) ? data.items : []).filter(Boolean);
    title.textContent = table;
    count.textContent = `${rows.length}${data.nextPageToken ? '+' : ''} rows`;
    if (rows.length === 0) {
      body.replaceChildren();
      return show('This table has no rows yet.');
    }
    const names = Object.keys(rows[0].values ?? {}).slice(0, columns);
    const t = el('table');
    const head = el('tr');
    head.append(...names.map((n) => el('th', '', n)));
    t.append(el('thead'), el('tbody'));
    t.tHead.append(head);
    t.tBodies[0].append(
      ...rows.map((r) => {
        const tr = el('tr');
        tr.append(
          ...names.map((n) => {
            const v = r.values?.[n];
            const td = el('td', typeof v === 'number' ? 'num' : '', cell(v));
            td.dataset.dashPrivate = '';
            td.title = td.textContent;
            return td;
          }),
        );
        return tr;
      }),
    );
    body.replaceChildren(t);
  } catch (err) {
    dash.log('Coda call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Coda API token in settings.');
    show(err.code ? `Could not reach Coda (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
