// A Notion database as a board grouped by a status or select property (or as a list), refreshed
// every 5 minutes. Rows move between groups and new rows are added through Notion's API.
const API = 'https://api.notion.com/v1';
const HEADERS = {
  authorization: 'Bearer {{secrets.NOTION_TOKEN}}',
  'notion-version': '2026-03-11',
  'content-type': 'application/json',
};
const NONE = '\u0000none';
const board = document.getElementById('board');
const title = document.getElementById('title');
const message = document.getElementById('message');
const search = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const filter = /** @type {HTMLSelectElement} */ (document.getElementById('filter'));
const form = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('name'));
const groupSelect = /** @type {HTMLSelectElement} */ (document.getElementById('group'));
const tabs = /** @type {HTMLButtonElement[]} */ (
  /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')])
);

let view = 'board';
let source = '';
let schema = null;
let schemaAt = 0;
let pages = [];
let group = null; // { name, type, options: [{ name, color }] }
let filterProp = null; // { name, type }

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Notion integration secret in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Notion did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Notion (${code}).`
    : 'Notion sent an answer the pane could not read.';
}

function statusText(status) {
  if (status === 401) return 'Notion answered 401; check the integration secret.';
  if (status === 404) return 'Notion answered 404; share the database with your integration.';
  if (status === 400) return 'Notion answered 400; check the property names in settings.';
  return `Notion answered ${status}.`;
}

async function call(url, init = {}) {
  const res = await dash.fetch(url, { headers: HEADERS, ...init });
  if (!res.ok) throw Object.assign(new Error('notion'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function databaseId(value) {
  const match = String(value ?? '')
    .replace(/-/g, '')
    .match(/[0-9a-f]{32}/i);
  return match ? match[0].toLowerCase() : '';
}

const plain = (parts) =>
  Array.isArray(parts) ? parts.map((p) => p.plain_text ?? '').join('') : '';

function day(value) {
  if (typeof value !== 'string' || value === '') return '';
  const d = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** The names a select, status, multi-select or people value holds. */
function values(p) {
  if (!p) return [];
  if (p.type === 'select' || p.type === 'status') return p[p.type]?.name ? [p[p.type].name] : [];
  if (p.type === 'multi_select') return (p.multi_select ?? []).map((o) => o.name);
  if (p.type === 'people') return (p.people ?? []).map((u) => u.name ?? '').filter(Boolean);
  if (p.type === 'checkbox') return [p.checkbox ? 'Yes' : 'No'];
  return [];
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(text, color) {
  return el('span', color && color !== 'default' ? `chip c-${color}` : 'chip', text);
}

function pickProperties() {
  const props = Object.values(schema?.properties ?? {});
  const wantedGroup = String(dash.props.groupBy ?? '').trim();
  const g =
    props.find((p) => p.name === wantedGroup && (p.type === 'status' || p.type === 'select')) ??
    props.find((p) => p.type === 'status') ??
    props.find((p) => p.type === 'select');
  group = g ? { name: g.name, type: g.type, options: g[g.type]?.options ?? [] } : null;
  const wantedFilter = String(dash.props.filterBy ?? '').trim();
  const f =
    props.find((p) => p.name === wantedFilter) ??
    props.find((p) => p.type === 'multi_select') ??
    props.find((p) => p.type === 'people') ??
    props.find((p) => p.type === 'select' && p.name !== g?.name);
  filterProp = f ? { name: f.name, type: f.type } : null;

  groupSelect.replaceChildren(
    ...(group?.options ?? []).map((o) => {
      const option = el('option', '', o.name);
      option.value = o.name;
      return option;
    }),
  );
  groupSelect.hidden = !group;
}

function fillFilter() {
  const chosen = filter.value;
  const seen = new Set();
  for (const p of pages)
    for (const v of values(p.properties?.[filterProp?.name ?? ''])) seen.add(v);
  const all = el('option', '', filterProp ? `All · ${filterProp.name}` : 'No filter');
  all.value = '';
  filter.replaceChildren(
    all,
    ...[...seen].sort().map((v) => {
      const option = el('option', '', v);
      option.value = v;
      return option;
    }),
  );
  filter.value = seen.has(chosen) ? chosen : '';
  filter.hidden = !filterProp;
}

function card(page) {
  const props = Object.entries(page.properties ?? {});
  const titleEntry = props.find(([, v]) => v?.type === 'title');
  const div = el('div', 'card');
  div.append(el('span', 'name', (titleEntry ? plain(titleEntry[1].title) : '') || 'Untitled'));
  const chips = el('span', 'chips');
  for (const [name, p] of props) {
    if (name === group?.name || p?.type === 'title') continue;
    if (p?.type === 'date' && p.date?.start) chips.append(chip(day(p.date.start)));
    else if (p?.type === 'select' && p.select) chips.append(chip(p.select.name, p.select.color));
    else if (p?.type === 'multi_select')
      for (const o of (p.multi_select ?? []).slice(0, 3)) chips.append(chip(o.name, o.color));
    else if (p?.type === 'people') for (const n of values(p).slice(0, 2)) chips.append(chip(n));
    if (chips.childElementCount >= 4) break;
  }
  if (chips.childElementCount > 0) div.append(chips);
  if (group) {
    const move = el('select');
    move.setAttribute('aria-label', `${group.name} of this row`);
    const current = values(page.properties?.[group.name])[0] ?? '';
    for (const o of group.options) {
      const option = el('option', '', o.name);
      option.value = o.name;
      option.selected = o.name === current;
      move.append(option);
    }
    if (current === '') {
      const option = el('option', '', `No ${group.name}`);
      option.value = '';
      option.selected = true;
      move.prepend(option);
    }
    // LR-91: arrow keys change a closed menu in some browsers; choosing shows Move, which moves.
    const go = el('button', 'go', 'Move');
    go.type = 'button';
    go.hidden = true;
    move.addEventListener('change', () => {
      go.hidden = move.value === current;
    });
    go.addEventListener('click', () => {
      go.hidden = true;
      void moveTo(page, move.value);
    });
    div.append(move, go);
  }
  return div;
}

function visible() {
  const q = search.value.trim().toLowerCase();
  const f = filter.value;
  return pages.filter((p) => {
    if (f !== '' && !values(p.properties?.[filterProp?.name ?? '']).includes(f)) return false;
    if (q === '') return true;
    const t = Object.values(p.properties ?? {}).find((v) => v?.type === 'title');
    return plain(t?.title).toLowerCase().includes(q);
  });
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const rows = visible();
  board.className = view === 'list' || !group ? 'list' : '';
  if (rows.length === 0) {
    board.replaceChildren(el('p', 'empty', pages.length === 0 ? 'No rows yet.' : 'No rows match.'));
    return;
  }
  if (board.className === 'list') {
    board.replaceChildren(...rows.map(card));
    return;
  }
  const columns = new Map(group.options.map((o) => [o.name, { color: o.color, rows: [] }]));
  columns.set(NONE, { color: 'default', rows: [] });
  for (const p of rows) {
    const v = values(p.properties?.[group.name])[0] ?? NONE;
    if (!columns.has(v)) columns.set(v, { color: 'default', rows: [] });
    columns.get(v).rows.push(p);
  }
  const sections = [];
  for (const [name, col] of columns) {
    if (name === NONE && col.rows.length === 0) continue;
    const section = el('section', 'column');
    const h = el('h3');
    h.append(
      chip(name === NONE ? `No ${group.name}` : name, col.color),
      el('span', '', String(col.rows.length)),
    );
    section.append(h, ...col.rows.map(card));
    sections.push(section);
  }
  board.replaceChildren(...sections);
}

async function prepare(id) {
  const key = `source:${id}`;
  const stored = /** @type {any} */ (await dash.storage.get(key));
  if (typeof stored === 'string' && stored !== source) schemaAt = 0;
  if (typeof stored === 'string') source = stored;
  else {
    const db = await call(`${API}/databases/${id}`);
    source = db.data_sources?.[0]?.id ?? '';
    if (source === '') throw Object.assign(new Error('no source'), { status: 404 });
    await dash.storage.set(key, source);
    schemaAt = 0;
  }
  if (Date.now() - schemaAt > 3600_000) {
    schema = await call(`${API}/data_sources/${source}`);
    schemaAt = Date.now();
    title.textContent = plain(schema.title) || 'Notion board';
  }
  pickProperties();
}

async function load() {
  const id = databaseId(dash.props.database);
  if (id === '') {
    board.replaceChildren();
    return say('Paste a database link in settings, and share the database with your integration.');
  }
  try {
    await prepare(id);
    const page = await call(`${API}/data_sources/${source}/query`, {
      method: 'POST',
      body: JSON.stringify({
        page_size: 100,
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      }),
    });
    pages = page.results ?? [];
    say(page.has_more ? 'Showing the 100 most recently edited rows.' : '');
    fillFilter();
    render();
  } catch (err) {
    if (err?.status === 404) await dash.storage.remove(`source:${id}`);
    dash.log('Notion call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

function groupValue(name) {
  if (group.type === 'status') return { status: name === '' ? null : { name } };
  return { select: name === '' ? null : { name } };
}

async function moveTo(page, name) {
  try {
    const updated = await call(`${API}/pages/${page.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ properties: { [group.name]: groupValue(name) } }),
    });
    pages = pages.map((p) => (p.id === page.id ? updated : p));
    say('');
  } catch (err) {
    say(problem(err));
  }
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = nameInput.value.trim();
  const titleName = Object.values(schema?.properties ?? {}).find((p) => p.type === 'title')?.name;
  if (text === '' || !titleName || source === '') return;
  /** @type {Record<string, any>} */
  const properties = { [titleName]: { title: [{ text: { content: text } }] } };
  if (group && groupSelect.value !== '') properties[group.name] = groupValue(groupSelect.value);
  void (async () => {
    try {
      const created = await call(`${API}/pages`, {
        method: 'POST',
        body: JSON.stringify({
          parent: { type: 'data_source_id', data_source_id: source },
          properties,
        }),
      });
      pages = [created, ...pages];
      nameInput.value = '';
      say(`Added: ${text}`);
      fillFilter();
      render();
    } catch (err) {
      say(problem(err));
    }
  })();
});

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'board';
    render();
  });
search.addEventListener('input', render);
filter.addEventListener('change', render);

dash.refresh(300, load);
dash.onProps(() => {
  schemaAt = 0;
  void load();
});
