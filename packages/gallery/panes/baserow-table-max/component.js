// A Baserow table with search, a field filter, sorting and paging, refreshed every 10 minutes, and
// a form that adds a row (text, number, date, checkbox and single select fields).
const API = 'https://api.baserow.io/api/database';
const AUTH = { authorization: 'Token {{secrets.BASEROW_TOKEN}}' };
const PAGE = 50;
const OPS = [
  ['contains', 'contains'],
  ['contains_not', 'does not contain'],
  ['empty', 'is empty'],
  ['not_empty', 'is not empty'],
  ['higher_than', 'is more than'],
  ['lower_than', 'is less than'],
];
const WRITABLE = new Set([
  'text',
  'long_text',
  'url',
  'email',
  'phone_number',
  'number',
  'rating',
  'boolean',
  'date',
  'single_select',
]);
const body = document.getElementById('body');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');
const tools = /** @type {HTMLFormElement} */ (document.getElementById('tools'));
const searchBox = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const fieldBox = /** @type {HTMLSelectElement} */ (document.getElementById('field'));
const opBox = /** @type {HTMLSelectElement} */ (document.getElementById('op'));
const valueBox = /** @type {HTMLInputElement} */ (document.getElementById('value'));
const sortBox = /** @type {HTMLSelectElement} */ (document.getElementById('sort'));
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let meta = null;
let view = 'rows';
let page = 1;
let data = { count: 0, results: [] };

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 400)
    return 'Baserow answered 400; that filter or value does not fit the field.';
  if (err?.status === 401 || err?.status === 403)
    return `Baserow answered ${err.status}; check the database token and its permissions.`;
  if (err?.status === 404) return 'Baserow has no table with that ID for this token.';
  if (err?.status) return `Baserow answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Baserow database token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Baserow did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Baserow (${code}).`
    : 'Baserow sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('baserow'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function option(value, label, selected = false) {
  const o = /** @type {HTMLOptionElement} */ (el('option', '', label));
  o.value = value;
  o.selected = selected;
  return o;
}

async function table() {
  const wanted = String(dash.props.tableId ?? '').replace(/\D/g, '');
  if (meta && meta.wanted === wanted) return meta;
  const tables = await call('/tables/all-tables/');
  const all = Array.isArray(tables) ? tables : [];
  const found = wanted ? all.find((t) => String(t.id) === wanted) : all[0];
  const id = wanted || String(found?.id ?? '');
  if (id === '') throw Object.assign(new Error('none'), { status: 404 });
  const fields = /** @type {any[]} */ (await call(`/fields/table/${id}/`)) ?? [];
  fields.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  meta = { wanted, id, name: found?.name ?? `Table ${id}`, fields };
  fieldBox.replaceChildren(...fields.map((f) => option(f.name, f.name)));
  sortBox.replaceChildren(
    option('', 'Table order'),
    ...fields.flatMap((f) => [option(f.name, `${f.name} ↑`), option(`-${f.name}`, `${f.name} ↓`)]),
  );
  return meta;
}

const DATES = new Set(['date', 'created_on', 'last_modified']);

function cellText(value, field) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? '✓' : '';
  if (Array.isArray(value))
    return value
      .map((v) => cellText(v, null))
      .filter(Boolean)
      .join(', ');
  if (typeof value === 'object') {
    const inner = value.value ?? value.name ?? value.visible_name ?? '';
    return typeof inner === 'object' ? cellText(inner, null) : String(inner);
  }
  const text = String(value);
  if (field && DATES.has(field.type) && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    const d = new Date(text.length === 10 ? `${text}T12:00:00` : text);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return text;
}

function rowsView() {
  const fields = meta?.fields ?? [];
  const primary = fields.find((f) => f.primary) ?? fields[0];
  const others = fields.filter((f) => f !== primary).slice(0, 6);
  const rows = data.results ?? [];
  if (rows.length === 0) return [el('p', 'empty', 'No rows match.')];
  const ol = el('ol');
  for (const row of rows) {
    const li = el('li');
    const tags = el('span', 'meta');
    for (const f of others) {
      const text = cellText(row[f.name], f);
      if (text === '') continue;
      const tag = el('span', 'chip');
      tag.dataset.dashPrivate = '';
      tag.append(el('b', '', `${f.name}: `), text);
      tags.append(tag);
    }
    li.append(
      priv(el('span', 'name', cellText(row[primary?.name], primary) || 'Unnamed row')),
      el('span', 'side', `#${row.id}`),
      tags,
    );
    ol.append(li);
  }
  const pages = Math.max(1, Math.ceil(Number(data.count) / PAGE) || 1);
  const pager = el('div', 'legend');
  const prev = /** @type {HTMLButtonElement} */ (el('button', '', 'Previous'));
  prev.type = 'button';
  prev.disabled = page <= 1;
  prev.addEventListener('click', () => {
    page -= 1;
    void load();
  });
  const next = /** @type {HTMLButtonElement} */ (el('button', '', 'Next'));
  next.type = 'button';
  next.disabled = page >= pages;
  next.addEventListener('click', () => {
    page += 1;
    void load();
  });
  pager.append(prev, el('strong', '', `Page ${page} of ${pages}`), next);
  return [ol, pager];
}

function addView() {
  const form = /** @type {HTMLFormElement} */ (el('form'));
  const inputs = [];
  for (const f of (meta?.fields ?? []).filter((x) => WRITABLE.has(x.type) && !x.read_only)) {
    const label = el('label', '', f.name);
    let input;
    if (f.type === 'single_select') {
      input = el('select');
      input.append(
        option('', '—'),
        ...(f.select_options ?? []).map((o) => option(String(o.id), o.value)),
      );
    } else {
      input = /** @type {HTMLInputElement} */ (el('input'));
      input.type =
        f.type === 'boolean'
          ? 'checkbox'
          : f.type === 'date'
            ? 'date'
            : f.type === 'number' || f.type === 'rating'
              ? 'number'
              : 'text';
      if (f.type === 'number') input.step = 'any';
    }
    label.append(input);
    form.append(label);
    inputs.push({ field: f, input });
  }
  const add = /** @type {HTMLButtonElement} */ (el('button', 'primary', 'Add row'));
  add.type = 'submit';
  form.append(add);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const row = {};
    for (const { field, input } of inputs) {
      if (field.type === 'boolean') row[field.name] = input.checked;
      else if (input.value === '') continue;
      else if (field.type === 'single_select') row[field.name] = Number(input.value);
      else if (field.type === 'number' || field.type === 'rating')
        row[field.name] = Number(input.value);
      else row[field.name] = input.value;
    }
    add.disabled = true;
    void create(row);
  });
  return inputs.length > 0 ? [form] : [el('p', 'empty', 'This table has no fields to fill in.')];
}

async function create(row) {
  try {
    const made = await call(`/rows/table/${meta.id}/?user_field_names=true`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify(row),
    });
    say(`Added row #${made.id ?? ''}.`);
    view = 'rows';
    page = 1;
    await load();
  } catch (err) {
    say(problem(err));
    render();
  }
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  tools.hidden = view !== 'rows';
  title.textContent = meta?.name ?? 'Baserow';
  count.textContent = Number.isFinite(Number(data.count)) ? `${data.count} rows` : '';
  body.replaceChildren(...(view === 'add' ? addView() : rowsView()));
}

async function load() {
  try {
    const t = await table();
    const query = new URLSearchParams({
      user_field_names: 'true',
      size: String(PAGE),
      page: String(page),
    });
    const search = searchBox.value.trim() || String(dash.props.search ?? '').trim();
    if (search) query.set('search', search);
    const op = opBox.value;
    if (fieldBox.value && (valueBox.value.trim() || op === 'empty' || op === 'not_empty'))
      query.set(
        'filters',
        JSON.stringify({
          filter_type: 'AND',
          filters: [{ field: fieldBox.value, type: op, value: valueBox.value.trim() }],
        }),
      );
    if (sortBox.value) query.set('order_by', sortBox.value);
    data = await call(`/rows/table/${t.id}/?${query}`);
    if (view !== 'add') say('');
    render();
  } catch (err) {
    if (err?.status !== 400) meta = null;
    dash.log('Baserow call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

opBox.replaceChildren(...OPS.map(([v, label]) => option(v, label)));
tools.addEventListener('submit', (event) => {
  event.preventDefault();
  page = 1;
  void load();
});
for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'rows';
    render();
  });

dash.refresh(600, load);
dash.onProps(() => {
  page = 1;
  void load();
});
