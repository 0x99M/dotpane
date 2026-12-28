// Shows the rows of a Baserow table every 10 minutes: the primary field as the title and the next
// fields as labelled chips. With no table ID it takes the first table the database token can read.
const API = 'https://api.baserow.io/api/database';
const AUTH = { authorization: 'Token {{secrets.BASEROW_TOKEN}}' };
const list = document.getElementById('list');
const title = document.getElementById('title');
const note = document.getElementById('note');
const message = document.getElementById('message');

let meta = null;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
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

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('baserow'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

/** The table (from settings or the first one) and its fields; read once per settings change. */
async function table() {
  const wanted = String(dash.props.tableId ?? '').replace(/\D/g, '');
  if (meta && meta.wanted === wanted) return meta;
  const tables = await get('/tables/all-tables/');
  const all = Array.isArray(tables) ? tables : [];
  const found = wanted ? all.find((t) => String(t.id) === wanted) : all[0];
  const id = wanted || String(found?.id ?? '');
  if (id === '') throw Object.assign(new Error('none'), { status: 404 });
  const fields = await get(`/fields/table/${id}/`);
  meta = { wanted, id, name: found?.name ?? `Table ${id}`, fields: fields ?? [] };
  return meta;
}

const DATES = new Set(['date', 'created_on', 'last_modified']);

/** A Baserow cell as text: selects, links, files and people are objects or lists of them. */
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

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

async function load() {
  try {
    const t = await table();
    const size = Math.min(200, Math.max(5, Number(dash.props.rows) || 25));
    const search = String(dash.props.search ?? '').trim();
    const query = new URLSearchParams({ user_field_names: 'true', size: String(size) });
    if (search) query.set('search', search);
    const data = await get(`/rows/table/${t.id}/?${query}`);
    const fields = [...t.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const primary = fields.find((f) => f.primary) ?? fields[0];
    const others = fields.filter((f) => f !== primary).slice(0, 4);
    const rows = data.results ?? [];
    title.textContent = t.name;
    note.textContent = Number.isFinite(Number(data.count))
      ? `${data.count} ${search ? 'found' : 'rows'}`
      : '';
    say(rows.length === 0 ? (search ? 'No rows match the search.' : 'This table is empty.') : '');
    list.replaceChildren(
      ...rows.map((row) => {
        const li = document.createElement('li');
        const tags = chip('', 'meta');
        for (const f of others) {
          const text = cellText(row[f.name], f);
          if (text === '') continue;
          const tag = chip('');
          tag.dataset.dashPrivate = '';
          const label = document.createElement('b');
          label.textContent = `${f.name}: `;
          tag.append(label, text);
          tags.append(tag);
        }
        li.append(
          priv(chip(cellText(row[primary?.name], primary) || 'Unnamed row', 'name')),
          chip(`#${row.id}`, 'side'),
          tags,
        );
        return li;
      }),
    );
  } catch (err) {
    meta = null;
    dash.log('Baserow call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
