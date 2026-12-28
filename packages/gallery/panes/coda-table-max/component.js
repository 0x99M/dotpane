// A Coda table you can work in: filter and sort the rows, click a cell to edit it, add a row.
// Rows reload every 5 minutes; the column list (names, types, formulas) once an hour.
const API = 'https://coda.io/apis/v1';
const HEADERS = { authorization: 'Bearer {{secrets.CODA_TOKEN}}' };
const NUMERIC = new Set(['number', 'percent', 'currency', 'slider', 'scale', 'duration']);

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');
const tools = document.getElementById('tools');
const search = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const where = /** @type {HTMLSelectElement} */ (document.getElementById('where'));
const addToggle = /** @type {HTMLButtonElement} */ (document.getElementById('add-toggle'));
const addForm = /** @type {HTMLFormElement} */ (document.getElementById('add'));

let columns = [];
let columnsKey = '';
let columnsAt = 0;
let rows = [];
let sortCol = '';
let sortDir = 1;
let base = '';
let reloadTimer = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name'].includes(className)) node.dataset.dashPrivate = '';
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

function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? '✓' : '–';
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString() : '';
  if (Array.isArray(value)) return value.map(cell).filter(Boolean).join(', ');
  if (typeof value === 'string') return value.replace(/^```|```$/gu, '');
  return '';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: init.body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Coda did not accept the token. Check it, and that it may edit this doc.');
  if (res.status === 404) throw new Error('Coda could not find that doc or table. Check settings.');
  if (res.status === 429) throw new Error('Coda is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Coda answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function why(err) {
  dash.log('Coda call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Coda API token in settings.';
  return err.code ? `Could not reach Coda (${String(err.code)}).` : String(err.message);
}

function later() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void load(true), 4000);
}

/** Converts typed text to the value Coda expects for the column's type. */
function parse(col, text) {
  const type = String(col.format?.type ?? 'text');
  if (type === 'checkbox') return /^(1|true|yes|y|x|✓)$/iu.test(text.trim());
  if (NUMERIC.has(type) && text.trim() !== '' && Number.isFinite(Number(text))) return Number(text);
  return text;
}

async function save(row, col, value) {
  try {
    await call(`${base}/rows/${encodeURIComponent(String(row.id))}`, {
      method: 'PUT',
      body: JSON.stringify({ row: { cells: [{ column: col.id, value }] } }),
    });
    row.values = { ...row.values, [col.id]: value };
    show(`Saved ${String(col.name)}. Coda applies edits in a few seconds.`);
    render();
    later();
  } catch (err) {
    show(why(err));
    render();
  }
}

function edit(td, row, col) {
  if (col.calculated) return show(`${String(col.name)} is a formula, so it can't be edited here.`);
  if (col.format?.type === 'checkbox') return void save(row, col, row.values?.[col.id] !== true);
  const input = el('input');
  input.value = cell(row.values?.[col.id]);
  input.setAttribute('aria-label', `Edit ${String(col.name)}`);
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    if (keep && input.value !== cell(row.values?.[col.id]))
      void save(row, col, parse(col, input.value));
    else render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  td.replaceChildren(input);
  input.focus();
}

function visibleRows() {
  const q = search.value.trim().toLowerCase();
  const only = where.value;
  let list = rows;
  if (q)
    list = list.filter((r) =>
      columns
        .filter((c) => !only || c.id === only)
        .some((c) => cell(r.values?.[c.id]).toLowerCase().includes(q)),
    );
  if (sortCol) {
    list = [...list].sort((a, b) => {
      const x = a.values?.[sortCol];
      const y = b.values?.[sortCol];
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * sortDir;
      return cell(x).localeCompare(cell(y), undefined, { numeric: true }) * sortDir;
    });
  }
  return list;
}

function render() {
  const list = visibleRows();
  count.textContent =
    list.length === rows.length ? `${rows.length} rows` : `${list.length} of ${rows.length} rows`;
  const t = el('table');
  const head = el('tr');
  head.append(
    ...columns.map((c) => {
      const th = el('th');
      const b = el('button', 'sort', String(c.name ?? ''));
      b.type = 'button';
      if (sortCol === c.id) b.textContent += sortDir === 1 ? ' ↑' : ' ↓';
      b.setAttribute('aria-label', `Sort by ${String(c.name ?? '')}`);
      b.addEventListener('click', () => {
        sortDir = sortCol === c.id ? -sortDir : 1;
        sortCol = c.id;
        render();
      });
      th.append(b);
      return th;
    }),
  );
  t.append(el('thead'), el('tbody'));
  t.tHead.append(head);
  t.tBodies[0].append(
    ...list.map((r) => {
      const tr = el('tr');
      tr.append(
        ...columns.map((c) => {
          const v = r.values?.[c.id];
          const td = el('td', typeof v === 'number' ? 'num' : '', cell(v));
          td.dataset.dashPrivate = '';
          td.title = c.calculated ? 'Formula' : 'Click to edit';
          if (!c.calculated) td.classList.add('editable');
          td.tabIndex = c.calculated ? -1 : 0;
          td.addEventListener('click', () => {
            if (!td.querySelector('input')) edit(td, r, c);
          });
          td.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && e.target === td) edit(td, r, c);
          });
          return td;
        }),
      );
      return tr;
    }),
  );
  body.replaceChildren(list.length > 0 ? t : el('p', 'msg', 'No rows match.'));
}

function renderForm() {
  const editable = columns.filter((c) => !c.calculated).slice(0, 6);
  const fields = editable.map((c) => {
    const input = el('input');
    input.name = c.id;
    input.placeholder = String(c.name ?? '');
    input.setAttribute('aria-label', String(c.name ?? ''));
    return input;
  });
  const submit = el('button', 'act', 'Add row');
  submit.type = 'submit';
  addForm.replaceChildren(...fields, submit);
}

function pickList(items, kind) {
  tools.hidden = true;
  addForm.hidden = true;
  title.textContent = kind === 'doc' ? 'Your Coda docs' : 'Tables in this doc';
  count.textContent = String(items.length);
  const ul = el('ul');
  ul.append(
    ...items.map((item) => {
      const li = el('li');
      const sub = el('span', 'sub');
      sub.append(`${kind === 'doc' ? 'Doc ID' : 'ID'} `, el('span', 'id', String(item.id ?? '')));
      li.append(el('span', 'dot'), el('span', 'name', String(item.name ?? '')), el('span'), sub);
      return li;
    }),
  );
  body.replaceChildren(ul);
  show(`Copy a ${kind === 'doc' ? 'doc ID' : 'table name or ID'} into the settings.`);
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  const docId = String(dash.props.docId ?? '').trim();
  const table = String(dash.props.table ?? '').trim();
  try {
    if (!docId) {
      const data = await call('/docs?limit=25');
      return pickList(Array.isArray(data.items) ? data.items : [], 'doc');
    }
    if (!table) {
      const data = await call(`/docs/${encodeURIComponent(docId)}/tables?limit=50`);
      return pickList(Array.isArray(data.items) ? data.items : [], 'table');
    }
    base = `/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(table)}`;
    if (columnsKey !== base || Date.now() - columnsAt > 3_600_000) {
      const data = await call(`${base}/columns?visibleOnly=true&limit=50`);
      columns = (Array.isArray(data.items) ? data.items : []).filter((c) => c?.id);
      columnsKey = base;
      columnsAt = Date.now();
      where.replaceChildren(option('Any column', ''));
      for (const c of columns) where.append(option(String(c.name ?? ''), String(c.id)));
      renderForm();
    }
    const data = await call(`${base}/rows?valueFormat=simpleWithArrays&sortBy=natural&limit=100`);
    rows = (Array.isArray(data.items) ? data.items : []).filter(Boolean);
    title.textContent = table;
    tools.hidden = false;
    render();
    if (data.nextPageToken) show('Showing the first 100 rows.');
  } catch (err) {
    show(why(err));
  }
}

search.addEventListener('input', render);
where.addEventListener('change', render);
addToggle.addEventListener('click', () => {
  addForm.hidden = !addForm.hidden;
  addToggle.setAttribute('aria-expanded', String(!addForm.hidden));
});
addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inputs = [...addForm.querySelectorAll('input')];
  const cells = inputs
    .filter((i) => i.value.trim() !== '')
    .map((i) => ({
      column: i.name,
      value: parse(columns.find((c) => c.id === i.name) ?? {}, i.value),
    }));
  if (cells.length === 0) return show('Fill in at least one column.');
  const button = /** @type {HTMLButtonElement} */ (addForm.querySelector('button'));
  button.disabled = true;
  try {
    await call(`${base}/rows`, { method: 'POST', body: JSON.stringify({ rows: [{ cells }] }) });
    for (const i of inputs) i.value = '';
    show('Row added. Coda applies it in a few seconds.');
    later();
  } catch (err) {
    show(why(err));
  }
  button.disabled = false;
});

dash.refresh(300, load);
dash.onProps(() => {
  columnsKey = '';
  sortCol = '';
  void load();
});
