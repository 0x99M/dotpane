// Reads the status page you run on Atlassian Statuspage with your API key: unresolved incidents
// every 5 minutes, components every 10 minutes, and lists both with the worst first.
const API = 'https://api.statuspage.io/v1';
const AUTH = { authorization: 'OAuth {{secrets.STATUSPAGE_API_KEY}}', accept: 'application/json' };
const COMPONENT = {
  major_outage: ['bad', 0, 'Major outage'],
  partial_outage: ['orange', 1, 'Partial outage'],
  degraded_performance: ['warn', 2, 'Degraded'],
  under_maintenance: ['info', 3, 'Maintenance'],
  operational: ['ok', 4, 'Operational'],
};
const IMPACT = {
  critical: 'bad',
  major: 'orange',
  minor: 'warn',
  maintenance: 'info',
  none: 'off',
};
const STATUS = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  verifying: 'Verifying',
  completed: 'Completed',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let page = null;
let pageKey = '';
let pageAt = 0;
let components = [];
let componentsAt = 0;
let incidents = [];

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

function ago(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const compOf = (c) => COMPONENT[c?.status] ?? ['off', 5, 'Unknown'];

async function call(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...(cache ? { cache } : {}) });
  if (res.status === 401) throw new Error('Statuspage answered 401. Check the API key.');
  if (res.status === 404)
    throw new Error('Statuspage answered 404. Check the page ID in settings.');
  if (res.status === 420 || res.status === 429)
    throw new Error('Statuspage is rate limiting this key. It will retry shortly.');
  if (!res.ok) throw new Error(`Statuspage answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

async function loadPage() {
  const want = String(dash.props.page_id ?? '').trim();
  if (page && pageKey === want && Date.now() - pageAt < 3600000) return;
  const pages = await call('/pages', 3600);
  const all = (Array.isArray(pages) ? pages : []).filter((p) => p && p.id);
  page = want ? (all.find((p) => p.id === want) ?? { id: want, name: '' }) : all[0];
  if (!page) throw new Error('No pages found for this API key.');
  pageKey = want;
  pageAt = Date.now();
  componentsAt = 0;
}

function incidentRow(i) {
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = IMPACT[i.impact] ?? 'off';
  li.append(
    dot,
    el('span', 'name', String(i.name ?? 'Incident')),
    el('span', 'side', STATUS[i.status] ?? String(i.status ?? '')),
  );
  const updates = Array.isArray(i.incident_updates) ? i.incident_updates : [];
  const last = updates[0];
  const comps = (Array.isArray(i.components) ? i.components : []).map((c) => String(c?.name ?? ''));
  li.append(
    el(
      'span',
      'sub',
      [
        i.impact && i.impact !== 'none' ? `${String(i.impact)} impact` : '',
        `started ${ago(i.started_at ?? i.created_at)}`,
        comps.filter(Boolean).slice(0, 3).join(', '),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  if (last?.body)
    li.append(
      el('span', 'sub', `${ago(last.display_at ?? last.created_at)}: ${String(last.body)}`),
    );
  return li;
}

function componentRow(c, groups) {
  const li = el('li');
  const dot = el('span', 'dot');
  const [tone, , label] = compOf(c);
  dot.dataset.tone = tone;
  li.append(dot, el('span', 'name', String(c.name ?? 'Component')), el('span', 'side', label));
  const group = c.group_id ? groups.get(c.group_id) : '';
  if (group) li.append(el('span', 'sub', String(group)));
  return li;
}

function render() {
  document.getElementById('title').textContent = page?.name
    ? String(page.name)
    : 'Statuspage incidents';
  const groups = new Map(components.filter((c) => c?.group).map((c) => [c.id, c.name]));
  const comps = components
    .filter((c) => c && c.id && !c.group)
    .sort((a, b) => compOf(a)[1] - compOf(b)[1] || (a.position ?? 0) - (b.position ?? 0));
  const broken = comps.filter((c) => compOf(c)[1] < 3).length;
  document.getElementById('summary').textContent = incidents.length
    ? `${incidents.length} open incident${incidents.length === 1 ? '' : 's'}`
    : broken
      ? `${broken} component${broken === 1 ? '' : 's'} affected`
      : comps.length
        ? 'All systems operational'
        : '';
  const rows = [];
  if (incidents.length) {
    rows.push(el('li', 'label', 'Open incidents'));
    rows.push(...incidents.map(incidentRow));
  } else {
    rows.push(el('li', 'msg', 'No open incidents.'));
  }
  if (comps.length) {
    rows.push(el('li', 'label', `Components · ${comps.length}`));
    rows.push(...comps.slice(0, 80).map((c) => componentRow(c, groups)));
  }
  list.replaceChildren(...rows);
}

async function load() {
  msg.hidden = true;
  try {
    await loadPage();
    const id = encodeURIComponent(String(page.id));
    const jobs = [call(`/pages/${id}/incidents/unresolved?per_page=50`)];
    const fresh = Date.now() - componentsAt >= 595000;
    if (fresh) jobs.push(call(`/pages/${id}/components?per_page=100`));
    const [open, comps] = await Promise.all(jobs);
    incidents = (Array.isArray(open) ? open : []).filter((i) => i && i.id);
    if (fresh) {
      components = Array.isArray(comps) ? comps : [];
      componentsAt = Date.now();
    }
    render();
  } catch (err) {
    dash.log('Statuspage call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Statuspage API key in settings.');
    show(err.code ? `Could not reach Statuspage (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  page = null;
  load();
});
