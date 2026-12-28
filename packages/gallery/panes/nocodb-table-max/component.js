// A NocoDB Cloud table with a view switcher, search on the display column and paging, refreshed
// every 10 minutes, and a form that adds a record. Columns and views are read once per settings.
const API = 'https://app.nocodb.com/api/v2';
const AUTH = { 'xc-token': '{{secrets.NOCODB_TOKEN}}' };
const PAGE = 50;
const HIDDEN = new Set([
  'ID',
  'CreatedTime',
  'LastModifiedTime',
  'CreatedBy',
  'LastModifiedBy',
  'ForeignKey',
  'Order',
  'Button',
]);
const INPUTS = {
  SingleLineText: 'text',
  LongText: 'text',
  Email: 'email',
  URL: 'url',
  PhoneNumber: 'tel',
  Number: 'number',
  Decimal: 'number',
  Currency: 'number',
  Percent: 'number',
  Rating: 'number',
  Date: 'date',
  Checkbox: 'checkbox',
  SingleSelect: 'select',
};
const VIEW_TYPES = { 1: 'form', 2: 'gallery', 3: 'grid', 4: 'kanban', 5: 'map', 6: 'calendar' };
const body = document.getElementById('body');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');
const tools = /** @type {HTMLFormElement} */ (document.getElementById('tools'));
const viewBox = /** @type {HTMLSelectElement} */ (document.getElementById('view'));
const searchBox = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let meta = null;
let tab = 'records';
let offset = 0;
let data = { list: [], pageInfo: {} };

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 400) return 'NocoDB answered 400; check the values.';
  if (err?.status === 401 || err?.status === 403)
    return `NocoDB answered ${err.status}; check the API token.`;
  if (err?.status === 404) return 'NocoDB has no table or view with that ID for this token.';
  if (err?.status) return `NocoDB answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your NocoDB API token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'NocoDB did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach NocoDB (${code}).`
    : 'NocoDB sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('nocodb'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const clean = (v) => String(v ?? '').replace(/[^A-Za-z0-9_]/g, '');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(value, label, selected = false) {
  const o = /** @type {HTMLOptionElement} */ (el('option', '', label));
  o.value = value;
  o.selected = selected;
  return o;
}

async function table(id) {
  if (meta && meta.id === id) return meta;
  const t = await call(`/meta/tables/${id}`);
  const views = await call(`/meta/tables/${id}/views`);
  const columns = (t.columns ?? []).filter((c) => !c.system);
  const shown = columns.filter((c) => !c.pk);
  meta = {
    id,
    title: t.title || 'Table',
    columns,
    primary: shown.find((c) => c.pv) ?? shown[0],
    views: (views.list ?? []).filter((v) => v.type !== 1),
  };
  const wanted = clean(dash.props.viewId);
  viewBox.replaceChildren(
    ...meta.views.map((v) =>
      option(
        v.id,
        `${v.title || 'View'} (${VIEW_TYPES[v.type] ?? 'view'})`,
        wanted ? v.id === wanted : !!v.is_default,
      ),
    ),
  );
  return meta;
}

function cellText(value, column) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? '✓' : '';
  if (Array.isArray(value))
    return value
      .map((v) => cellText(v, null))
      .filter(Boolean)
      .join(', ');
  if (typeof value === 'object') {
    const name = value.Title ?? value.title ?? value.display_name ?? value.email ?? '';
    return typeof name === 'string' ? name : '';
  }
  const text = String(value);
  if ((column?.uidt === 'Date' || column?.uidt === 'DateTime') && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    const d = new Date(text.length === 10 ? `${text}T12:00:00` : text.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }
  if (column?.uidt === 'Links' && typeof value === 'number') return `${value} linked`;
  return text;
}

function recordsView() {
  const others = meta.columns
    .filter((c) => c !== meta.primary && !c.pk && !HIDDEN.has(c.uidt))
    .slice(0, 6);
  const rows = data.list ?? [];
  if (rows.length === 0) return [el('p', 'empty', 'No records match.')];
  const ol = el('ol');
  for (const row of rows) {
    const li = el('li');
    const tags = el('span', 'meta');
    for (const c of others) {
      const text = cellText(row[c.title], c);
      if (text === '') continue;
      const tag = el('span', 'chip');
      tag.append(el('b', '', `${c.title}: `), text);
      tags.append(tag);
    }
    const key = row.Id ?? row.id;
    li.append(
      el('span', 'name', cellText(row[meta.primary?.title], meta.primary) || 'Untitled'),
      el('span', 'side', key === undefined ? '' : `#${key}`),
      tags,
    );
    ol.append(li);
  }
  const total = Number(data.pageInfo?.totalRows);
  const pager = el('div', 'legend');
  const prev = /** @type {HTMLButtonElement} */ (el('button', '', 'Previous'));
  prev.type = 'button';
  prev.disabled = offset === 0;
  prev.addEventListener('click', () => {
    offset = Math.max(0, offset - PAGE);
    void load();
  });
  const next = /** @type {HTMLButtonElement} */ (el('button', '', 'Next'));
  next.type = 'button';
  next.disabled = data.pageInfo?.isLastPage !== false;
  next.addEventListener('click', () => {
    offset += PAGE;
    void load();
  });
  const end = offset + rows.length;
  pager.append(
    prev,
    el('strong', '', `${offset + 1}–${end}${Number.isFinite(total) ? ` of ${total}` : ''}`),
    next,
  );
  return [ol, pager];
}

function addView() {
  const form = /** @type {HTMLFormElement} */ (el('form'));
  const inputs = [];
  for (const c of meta.columns.filter((x) => INPUTS[x.uidt] && !x.pk)) {
    const label = el('label', '', c.title);
    let input;
    if (c.uidt === 'SingleSelect') {
      input = el('select');
      input.append(
        option('', '—'),
        ...(c.colOptions?.options ?? []).map((o) => option(o.title, o.title)),
      );
    } else {
      input = /** @type {HTMLInputElement} */ (el('input'));
      input.type = INPUTS[c.uidt];
      if (input.type === 'number') input.step = 'any';
    }
    label.append(input);
    form.append(label);
    inputs.push({ column: c, input });
  }
  const add = /** @type {HTMLButtonElement} */ (el('button', 'primary', 'Add record'));
  add.type = 'submit';
  form.append(add);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const record = {};
    for (const { column, input } of inputs) {
      if (column.uidt === 'Checkbox') record[column.title] = input.checked;
      else if (input.value === '') continue;
      else if (input.type === 'number') record[column.title] = Number(input.value);
      else record[column.title] = input.value;
    }
    add.disabled = true;
    void create(record);
  });
  return inputs.length > 0 ? [form] : [el('p', 'empty', 'This table has no columns to fill in.')];
}

async function create(record) {
  try {
    const made = await call(`/tables/${meta.id}/records`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify(record),
    });
    const id = Array.isArray(made) ? made[0]?.Id : made?.Id;
    say(id === undefined ? 'Record added.' : `Added record #${id}.`);
    tab = 'records';
    await load();
  } catch (err) {
    say(problem(err));
    render();
  }
}

function render() {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.view === tab));
  tools.hidden = tab !== 'records';
  title.textContent = meta?.title ?? 'NocoDB';
  const total = Number(data.pageInfo?.totalRows);
  count.textContent = Number.isFinite(total) ? `${total} records` : '';
  if (meta) body.replaceChildren(...(tab === 'add' ? addView() : recordsView()));
}

async function load() {
  const id = clean(dash.props.tableId);
  if (id === '') {
    body.replaceChildren();
    return say('Add a table ID in settings (Table > Details > API snippets).');
  }
  try {
    const t = await table(id);
    const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (viewBox.value) query.set('viewId', viewBox.value);
    const term = searchBox.value.trim().replace(/[(),~]/g, ' ');
    if (term && t.primary) query.set('where', `(${t.primary.title},like,%${term}%)`);
    data = await call(`/tables/${id}/records?${query}`);
    if (tab !== 'add') say('');
    render();
  } catch (err) {
    if (err?.status !== 400) meta = null;
    dash.log('NocoDB call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

tools.addEventListener('submit', (event) => {
  event.preventDefault();
  offset = 0;
  void load();
});
viewBox.addEventListener('change', () => {
  offset = 0;
  void load();
});
for (const t of tabs)
  t.addEventListener('click', () => {
    tab = t.dataset.view ?? 'records';
    render();
  });

dash.refresh(600, load);
dash.onProps(() => {
  offset = 0;
  void load();
});
