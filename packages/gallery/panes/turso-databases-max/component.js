// Every 15 minutes: a Turso organization's usage this month against its plan's quotas, rows read
// per database, and for the picked database its usage, group locations and top queries.
// The plan, its quotas and the groups are read once an hour.
const API = 'https://api.turso.tech/v1';
const AUTH = { authorization: 'Bearer {{secrets.TURSO_TOKEN}}', accept: 'application/json' };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
let org = { prop: null, slug: '' };
let slow = { at: 0, slug: '', plan: '', quotas: {}, groups: [] };
let databases = [];
let perDb = new Map();
let picked = '';
const stats = new Map();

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

function why(err) {
  dash.log('Turso call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Turso API token in settings.';
  return err.code ? `Could not reach Turso (${String(err.code)}).` : String(err.message);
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

/** Plan, quotas and groups change rarely: once an hour. A failure here only hides the quotas. */
async function readSlow(path, slug) {
  if (slow.slug === slug && Date.now() - slow.at < 3600000) return;
  try {
    const [sub, plans, groups] = await Promise.all([
      get(`${path}/subscription`),
      get(`${path}/plans`),
      get(`${path}/groups`),
    ]);
    const plan = String(sub?.subscription?.plan ?? sub?.subscription?.name ?? '');
    const found = (Array.isArray(plans?.plans) ? plans.plans : []).find((p) => p?.name === plan);
    slow = {
      at: Date.now(),
      slug,
      plan,
      quotas: found?.quotas ?? {},
      groups: Array.isArray(groups?.groups) ? groups.groups : [],
    };
  } catch (err) {
    dash.log('Turso plan failed:', err.code ?? err.message);
    slow = { at: Date.now(), slug, plan: '', quotas: {}, groups: [] };
  }
}

async function readStats(name, force) {
  const known = stats.get(name);
  if (!force && known && Date.now() - known.at < 900000) return;
  try {
    const data = await get(
      `/organizations/${encodeURIComponent(org.slug)}/databases/${encodeURIComponent(name)}/stats`,
    );
    stats.set(name, {
      at: Date.now(),
      top: Array.isArray(data?.top_queries) ? data.top_queries : [],
    });
  } catch (err) {
    stats.set(name, { at: Date.now(), top: [], error: why(err) });
  }
}

function meters(total) {
  const q = slow.quotas;
  const num = (v) => count.format(v);
  const rows = [
    { label: 'Rows read', used: +total.rows_read || 0, quota: +q.rowsRead || 0, fmt: num },
    { label: 'Rows written', used: +total.rows_written || 0, quota: +q.rowsWritten || 0, fmt: num },
    { label: 'Storage', used: +total.storage_bytes || 0, quota: +q.storage || 0, fmt: bytes },
    { label: 'Databases', used: databases.length, quota: +q.databases || 0, fmt: String },
  ];
  document.getElementById('meters').replaceChildren(
    ...rows.map(({ label, used, quota, fmt }) => {
      const box = el('div', 'meter');
      const share = quota > 0 ? Math.min(used / quota, 1) : 0;
      const bar = el('span', 'fill');
      bar.style.width = `${Math.round(share * 100)}%`;
      bar.dataset.tone = share >= 0.9 ? 'bad' : 'ok';
      const track = el('span', 'track');
      track.append(bar);
      box.append(
        el('span', 'label', String(label)),
        el(
          'span',
          'value',
          quota > 0
            ? `${fmt(used)} of ${fmt(quota)} · ${Math.round(share * 100)}%`
            : String(fmt(used)),
        ),
        track,
      );
      return box;
    }),
  );
}

function chart() {
  const svg = document.getElementById('chart');
  const rows = [...databases]
    .sort(
      (a, b) =>
        (Number(perDb.get(b.DbId)?.rows_read) || 0) - (Number(perDb.get(a.DbId)?.rows_read) || 0),
    )
    .slice(0, 12);
  const w = 300;
  const h = 60;
  const values = rows.map((d) => Number(perDb.get(d.DbId)?.rows_read) || 0);
  const max = Math.max(...values, 1);
  const bw = w / Math.max(rows.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    rows.length ? `Rows read this month by database, top ${rows.length}` : 'No databases',
  );
  svg.replaceChildren(
    ...rows.map((d, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((values[i] / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute('class', d.Name === picked ? 'bar hi' : 'bar');
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${String(d.Name)} · ${count.format(values[i])} rows read`;
      bar.append(title);
      return bar;
    }),
  );
}

function renderDetail() {
  const d = databases.find((x) => x.Name === picked);
  if (!d) return;
  const u = perDb.get(d.DbId) ?? {};
  const blocked = d.block_reads || d.block_writes;
  document.getElementById('dot').dataset.tone = blocked ? 'bad' : 'ok';
  document.getElementById('name').textContent = String(d.Name);
  const chip = document.getElementById('state');
  chip.textContent = blocked ? `${d.block_writes ? 'Writes' : 'Reads'} blocked` : 'Active';
  chip.dataset.tone = blocked ? 'bad' : 'ok';
  const group = slow.groups.find((g) => g?.name === d.group);
  document.getElementById('specs').textContent = [
    d.group ? `group ${String(d.group)}` : '',
    group && Array.isArray(group.locations) ? `in ${group.locations.join(', ')}` : '',
    group?.version ? `version ${String(group.version)}` : '',
    d.parent?.name ? `branch of ${String(d.parent.name)}` : '',
    d.delete_protection ? 'delete protection on' : '',
    String(d.Hostname ?? ''),
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('db-read').textContent = count.format(Number(u.rows_read) || 0);
  document.getElementById('db-written').textContent = count.format(Number(u.rows_written) || 0);
  document.getElementById('db-storage').textContent = bytes(u.storage_bytes);
  document.getElementById('db-synced').textContent = bytes(u.bytes_synced);
  const box = document.getElementById('queries');
  const s = stats.get(d.Name);
  if (!s) return box.replaceChildren();
  if (s.error) return box.replaceChildren(el('li', 'msg', s.error));
  if (s.top.length === 0) return box.replaceChildren(el('li', 'msg', 'No queries recorded yet.'));
  box.replaceChildren(
    ...s.top.slice(0, 10).map((row) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = Number(row.rows_written) > 0 ? 'warn' : 'info';
      li.append(
        dot,
        priv(el('code', 'name', String(row.query ?? '').replace(/\s+/gu, ' '))),
        el('span', 'side', `${count.format(Number(row.rows_read) || 0)} read`),
        el('span', 'sub', `${count.format(Number(row.rows_written) || 0)} rows written`),
      );
      return li;
    }),
  );
}

function render(slug, total) {
  document.getElementById('summary').textContent = [
    slug,
    slow.plan ? `${slow.plan[0].toUpperCase()}${slow.plan.slice(1)} plan` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  meters(total);
  if (databases.length === 0) {
    document.getElementById('name').textContent = 'No databases in this organization';
    return;
  }
  chart();
  picker.replaceChildren(
    ...databases.map((d) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(d.Name === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = d.block_reads || d.block_writes ? 'bad' : 'ok';
      button.append(
        dot,
        priv(el('span', 'name', String(d.Name))),
        el('span', 'side', bytes(perDb.get(d.DbId)?.storage_bytes)),
      );
      button.addEventListener('click', async () => {
        picked = d.Name;
        render(slug, total);
        await readStats(d.Name, false);
        render(slug, total);
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.org ?? '').trim();
  try {
    const slug = await findOrg(prop);
    const path = `/organizations/${encodeURIComponent(slug)}`;
    const [data, usage] = await Promise.all([
      get(`${path}/databases`),
      get(`${path}/usage`),
      readSlow(path, slug),
    ]);
    databases = (Array.isArray(data?.databases) ? data.databases : []).filter((d) => d?.Name);
    perDb = new Map();
    const rows = usage?.organization?.databases ?? usage?.databases ?? [];
    for (const u of Array.isArray(rows) ? rows : []) if (u?.uuid) perDb.set(u.uuid, u.total ?? {});
    const read = (d) => Number(perDb.get(d.DbId)?.rows_read) || 0;
    databases.sort((a, b) => read(b) - read(a));
    if (!databases.some((d) => d.Name === picked)) picked = databases[0]?.Name ?? '';
    if (picked) await readStats(picked, true);
    render(slug, usage?.organization?.usage ?? {});
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(900, load);
dash.onProps(load);
