// Every 10 minutes: the databases of a Turso organization with this month's rows read, rows
// written and storage, per database and in total. With no slug set, the first organization is used.
const API = 'https://api.turso.tech/v1';
const AUTH = { authorization: 'Bearer {{secrets.TURSO_TOKEN}}', accept: 'application/json' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
let org = { prop: null, slug: '' };

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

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

function bytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let x = v / 1024;
  let i = 0;
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024;
    i += 1;
  }
  return `${x >= 10 ? Math.round(x) : x.toFixed(1)} ${units[i]}`;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Turso answered ${res.status}. Check the token and organization.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function findOrg(prop) {
  if (org.prop === prop && org.slug) return org.slug;
  let slug = prop;
  if (!slug) {
    const data = await get('/organizations');
    const rows = Array.isArray(data)
      ? data
      : Array.isArray(data?.organizations)
        ? data.organizations
        : [];
    slug = String(rows.find((o) => o?.slug)?.slug ?? '');
    if (!slug) throw new Error('This token sees no organization. Set the slug in settings.');
  }
  org = { prop, slug };
  return slug;
}

function render(slug, databases, usage) {
  const total = usage?.organization?.usage ?? {};
  const perDb = new Map();
  const rows = usage?.organization?.databases ?? usage?.databases ?? [];
  for (const u of Array.isArray(rows) ? rows : []) if (u?.uuid) perDb.set(u.uuid, u.total ?? {});
  document.getElementById('summary').textContent =
    `${slug} · ${databases.length} ${databases.length === 1 ? 'database' : 'databases'}`;
  document.getElementById('read').textContent = count.format(Number(total.rows_read) || 0);
  document.getElementById('written').textContent = count.format(Number(total.rows_written) || 0);
  document.getElementById('storage').textContent = bytes(total.storage_bytes);
  if (databases.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No databases in this organization.'));
  const size = (d) => Number(perDb.get(d.DbId)?.storage_bytes) || 0;
  databases.sort((a, b) => size(b) - size(a));
  list.replaceChildren(
    ...databases.map((d) => {
      const u = perDb.get(d.DbId) ?? {};
      const blocked = d.block_reads || d.block_writes;
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = blocked ? 'bad' : 'ok';
      li.append(
        dot,
        priv(el('span', 'name', String(d.Name ?? d.DbId))),
        el('span', 'side', bytes(u.storage_bytes)),
        el(
          'span',
          'sub',
          [
            blocked ? `${d.block_writes ? 'writes' : 'reads'} blocked` : '',
            `${count.format(Number(u.rows_read) || 0)} read`,
            `${count.format(Number(u.rows_written) || 0)} written`,
            d.group ? `group ${String(d.group)}` : '',
            String(d.primaryRegion ?? ''),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.org ?? '').trim();
  try {
    const slug = await findOrg(prop);
    const path = `/organizations/${encodeURIComponent(slug)}`;
    const [data, usage] = await Promise.all([get(`${path}/databases`), get(`${path}/usage`)]);
    const databases = (Array.isArray(data?.databases) ? data.databases : []).filter((d) => d?.Name);
    render(slug, databases, usage);
  } catch (err) {
    dash.log('Turso call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Turso API token in settings.');
    show(err.code ? `Could not reach Turso (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
