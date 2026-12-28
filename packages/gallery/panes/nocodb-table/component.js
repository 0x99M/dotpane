// Shows the records of a NocoDB Cloud table (optionally through one of its views) every 10 minutes:
// the display column as the title and the next columns as labelled chips.
const API = 'https://app.nocodb.com/api/v2';
const AUTH = { 'xc-token': '{{secrets.NOCODB_TOKEN}}' };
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

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('nocodb'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const clean = (v) => String(v ?? '').replace(/[^A-Za-z0-9_]/g, '');

/** The table's title and columns, read once per settings change. */
async function table(id) {
  if (meta && meta.id === id) return meta;
  const t = await get(`/meta/tables/${id}`);
  meta = { id, title: t.title || 'Table', columns: t.columns ?? [] };
  return meta;
}

/** A NocoDB value as text: links, users and attachments are objects or lists of them. */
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
      return column.uidt === 'Date'
        ? d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
        : d.toLocaleString([], {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          });
  }
  if (column?.uidt === 'Links' && typeof value === 'number') return `${value} linked`;
  return text;
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

async function load() {
  const id = clean(dash.props.tableId);
  if (id === '') {
    title.textContent = 'NocoDB';
    list.replaceChildren();
    return say('Add a table ID in settings (Table > Details > API snippets).');
  }
  try {
    const t = await table(id);
    const limit = Math.min(200, Math.max(5, Number(dash.props.rows) || 25));
    const query = new URLSearchParams({ limit: String(limit) });
    const view = clean(dash.props.viewId);
    if (view) query.set('viewId', view);
    const data = await get(`/tables/${id}/records?${query}`);
    const columns = t.columns.filter((c) => !c.system && !c.pk);
    const primary = columns.find((c) => c.pv) ?? columns[0];
    const others = columns.filter((c) => c !== primary && !HIDDEN.has(c.uidt)).slice(0, 4);
    const rows = data.list ?? [];
    const total = Number(data.pageInfo?.totalRows);
    title.textContent = t.title;
    note.textContent = Number.isFinite(total) ? `${total} records` : '';
    say(rows.length === 0 ? 'No records here yet.' : '');
    list.replaceChildren(
      ...rows.map((row) => {
        const li = document.createElement('li');
        const tags = chip('', 'meta');
        for (const c of others) {
          const text = cellText(row[c.title], c);
          if (text === '') continue;
          const tag = chip('');
          const label = document.createElement('b');
          label.textContent = `${c.title}: `;
          tag.append(label, text);
          tags.append(tag);
        }
        const key = row.Id ?? row.id;
        li.append(
          chip(cellText(row[primary?.title], primary) || 'Untitled', 'name'),
          chip(key === undefined ? '' : `#${key}`, 'side'),
          tags,
        );
        return li;
      }),
    );
  } catch (err) {
    meta = null;
    dash.log('NocoDB call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
