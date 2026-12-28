// Lists the rows of a Notion database every 5 minutes: the title of each page and a few of its
// properties. The database's data source ID is looked up once and kept in dash.storage.
const API = 'https://api.notion.com/v1';
const HEADERS = {
  authorization: 'Bearer {{secrets.NOTION_TOKEN}}',
  'notion-version': '2026-03-11',
  'content-type': 'application/json',
};
const list = document.getElementById('list');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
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
  return `Notion answered ${status}.`;
}

/** A database ID from a pasted link or ID: 32 hex digits, with or without dashes. */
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
  return value.length === 10
    ? d.toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : d.toLocaleString([], {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
}

const number = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString() : '');

/** One property value as short text, and the Notion colour of a select-like value. */
function propText(p) {
  if (!p || typeof p !== 'object') return { text: '' };
  switch (p.type) {
    case 'title':
    case 'rich_text':
      return { text: plain(p[p.type]) };
    case 'number':
      return { text: number(p.number) };
    case 'select':
    case 'status':
      return { text: p[p.type]?.name ?? '', color: p[p.type]?.color };
    case 'multi_select':
      return { text: (p.multi_select ?? []).map((o) => o.name).join(', ') };
    case 'date':
      return {
        text: p.date ? [day(p.date.start), day(p.date.end)].filter(Boolean).join(' → ') : '',
      };
    case 'checkbox':
      return { text: p.checkbox ? 'Yes' : 'No' };
    case 'people':
      return {
        text: (p.people ?? [])
          .map((u) => u.name ?? '')
          .filter(Boolean)
          .join(', '),
      };
    case 'url':
    case 'email':
    case 'phone_number':
      return { text: typeof p[p.type] === 'string' ? p[p.type] : '' };
    case 'created_time':
    case 'last_edited_time':
      return { text: day(p[p.type]) };
    case 'unique_id':
      return {
        text: p.unique_id
          ? [p.unique_id.prefix, p.unique_id.number].filter((x) => x != null).join('-')
          : '',
      };
    case 'relation':
      return {
        text:
          Array.isArray(p.relation) && p.relation.length > 0 ? `${p.relation.length} linked` : '',
      };
    case 'files':
      return {
        text: Array.isArray(p.files) && p.files.length > 0 ? `${p.files.length} files` : '',
      };
    case 'formula': {
      const f = p.formula ?? {};
      if (f.type === 'number') return { text: number(f.number) };
      if (f.type === 'boolean') return { text: f.boolean ? 'Yes' : 'No' };
      if (f.type === 'date') return { text: day(f.date?.start) };
      return { text: typeof f.string === 'string' ? f.string : '' };
    }
    case 'rollup': {
      const r = p.rollup ?? {};
      if (r.type === 'number') return { text: number(r.number) };
      if (r.type === 'date') return { text: day(r.date?.start) };
      return { text: Array.isArray(r.array) ? `${r.array.length} items` : '' };
    }
    default:
      return { text: '' };
  }
}

const SIMPLE = new Set([
  'select',
  'status',
  'multi_select',
  'date',
  'number',
  'people',
  'checkbox',
  'rich_text',
  'formula',
]);

async function dataSource(id) {
  const key = `source:${id}`;
  const stored = /** @type {any} */ (await dash.storage.get(key));
  if (typeof stored === 'string') return stored;
  const res = await dash.fetch(`${API}/databases/${id}`, { headers: HEADERS });
  if (!res.ok) throw Object.assign(new Error('lookup'), { status: res.status });
  const db = /** @type {any} */ (/** @type {any} */ (await res.json()));
  const source = db.data_sources?.[0]?.id;
  if (typeof source !== 'string') throw Object.assign(new Error('no data source'), { status: 404 });
  await dash.storage.set(key, source);
  await dash.storage.set(`name:${id}`, plain(db.title) || 'Notion database');
  return source;
}

async function load() {
  const id = databaseId(dash.props.database);
  if (id === '') {
    list.replaceChildren();
    count.textContent = '';
    return say('Paste a database link in settings, and share the database with your integration.');
  }
  try {
    const source = await dataSource(id);
    title.textContent = String((await dash.storage.get(`name:${id}`)) ?? 'Notion database');
    const sort = String(dash.props.sort ?? 'Last edited');
    const sorts =
      sort === 'Title'
        ? []
        : [
            {
              timestamp: sort === 'Created' ? 'created_time' : 'last_edited_time',
              direction: 'descending',
            },
          ];
    const res = await dash.fetch(`${API}/data_sources/${source}/query`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ page_size: 50, sorts }),
    });
    if (res.status === 404) await dash.storage.remove(`source:${id}`);
    if (!res.ok) return say(statusText(res.status));
    /** @type {{ results: { id: string, icon: { type: string, emoji?: string } | null, properties: Record<string, any> }[], has_more: boolean }} */
    const page = /** @type {any} */ (/** @type {any} */ (await res.json()));
    const rows = (page.results ?? []).map((p) => {
      const entries = Object.entries(p.properties ?? {});
      const titleEntry = entries.find(([, v]) => v?.type === 'title');
      return {
        page: p,
        entries,
        name: titleEntry ? plain(titleEntry[1].title) : '',
      };
    });
    if (sort === 'Title') rows.sort((a, b) => a.name.localeCompare(b.name));
    const wanted = Array.isArray(dash.props.properties)
      ? dash.props.properties.map((s) => String(s).trim()).filter(Boolean)
      : [];
    count.textContent = `${rows.length}${page.has_more ? '+' : ''} rows`;
    say(rows.length === 0 ? 'This database has no rows yet.' : '');
    list.replaceChildren(
      ...rows.map(({ page: p, entries, name }) => {
        const li = document.createElement('li');
        const head = document.createElement('span');
        head.className = 'name';
        if (p.icon?.type === 'emoji' && typeof p.icon.emoji === 'string') {
          const icon = document.createElement('span');
          icon.className = 'icon';
          icon.textContent = p.icon.emoji;
          head.append(icon);
        }
        head.append(name || 'Untitled');
        const props = document.createElement('span');
        props.className = 'props';
        const shown =
          wanted.length > 0
            ? entries.filter(([k]) => wanted.includes(k))
            : entries.filter(([, v]) => SIMPLE.has(v?.type) && propText(v).text !== '').slice(0, 2);
        for (const [key, value] of shown) {
          const { text, color } = propText(value);
          if (text === '') continue;
          const chip = document.createElement('span');
          chip.className = color && color !== 'default' ? `chip c-${color}` : 'chip';
          const label = document.createElement('b');
          label.textContent = `${key} `;
          chip.append(label, text);
          props.append(chip);
        }
        li.append(head);
        if (props.childElementCount > 0) li.append(props);
        return li;
      }),
    );
  } catch (err) {
    if (err?.status) return say(statusText(err.status));
    dash.log('Notion call failed:', err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
