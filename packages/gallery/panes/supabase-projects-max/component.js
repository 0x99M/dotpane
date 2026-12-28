// Every 10 minutes: your Supabase projects and the service health of the picked one; every 30
// minutes its API request counts and edge functions. Paused projects skip the health check.
const API = 'https://api.supabase.com/v1';
const AUTH = { authorization: 'Bearer {{secrets.SUPABASE_TOKEN}}' };
const STATUS = {
  ACTIVE_HEALTHY: ['Healthy', 'ok'],
  ACTIVE_UNHEALTHY: ['Unhealthy', 'bad'],
  INACTIVE: ['Paused', 'off'],
  COMING_UP: ['Coming up', 'warn'],
  GOING_DOWN: ['Going down', 'warn'],
  PAUSING: ['Pausing', 'warn'],
  RESTORING: ['Restoring', 'warn'],
  RESTARTING: ['Restarting', 'warn'],
  UPGRADING: ['Upgrading', 'warn'],
  RESIZING: ['Resizing', 'warn'],
  PROMOTING: ['Promoting', 'warn'],
  INIT_FAILED: ['Setup failed', 'bad'],
  RESTORE_FAILED: ['Restore failed', 'bad'],
  PAUSE_FAILED: ['Pause failed', 'bad'],
  REMOVED: ['Removed', 'off'],
};
const SERVICES = [
  ['db', 'Database'],
  ['auth', 'Auth'],
  ['rest', 'REST API'],
  ['realtime', 'Realtime'],
  ['storage', 'Storage'],
  ['pooler', 'Pooler'],
];
const HEALTH = {
  ACTIVE_HEALTHY: ['Healthy', 'ok'],
  COMING_UP: ['Coming up', 'warn'],
  UNHEALTHY: ['Unhealthy', 'bad'],
};
const INTERVALS = { 'Last hour': '1hr', 'Last 24 hours': '1day', 'Last 7 days': '7day' };
const KINDS = [
  ['total_rest_requests', 'REST'],
  ['total_auth_requests', 'Auth'],
  ['total_storage_requests', 'Storage'],
  ['total_realtime_requests', 'Realtime'],
];
const RANK = { bad: 0, warn: 1, ok: 2, off: 3 };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const numbers = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
let projects = [];
let picked = '';
const detail = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('Supabase call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Supabase access token in settings.';
  return err.code ? `Could not reach Supabase (${String(err.code)}).` : String(err.message);
}

function ago(ms) {
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const statusOf = (p) => STATUS[p?.status] ?? [String(p?.status ?? 'Unknown'), 'off'];
const ref = (p) => String(p.ref ?? p.id);

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok)
    throw new Error(`Supabase answered ${res.status} for ${path.split('?')[0].split('/').pop()}.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadDetail(p, force) {
  const id = ref(p);
  const d = detail.get(id) ?? { healthAt: 0, slowAt: 0, interval: '' };
  const interval = INTERVALS[String(dash.props.interval)] ?? '1day';
  const jobs = [];
  if (p.status !== 'INACTIVE' && (force || Date.now() - d.healthAt > 600000))
    jobs.push(
      get(`/projects/${id}/health?services=${SERVICES.map((s) => s[0]).join(',')}&timeout_ms=4000`)
        .then((h) => {
          d.health = Array.isArray(h) ? h : [];
          d.healthError = '';
        })
        .catch((err) => {
          d.health = [];
          d.healthError = why(err);
        })
        .finally(() => {
          d.healthAt = Date.now();
        }),
    );
  if (Date.now() - d.slowAt > 1800000 || d.interval !== interval) {
    d.slowAt = Date.now();
    d.interval = interval;
    jobs.push(
      get(`/projects/${id}/analytics/endpoints/usage.api-counts?interval=${interval}`, 900)
        .then((c) => {
          d.counts = Array.isArray(c?.result) ? c.result.filter(Boolean) : [];
          d.countsError = c?.error ? String(c.error.message ?? 'Counts unavailable') : '';
        })
        .catch((err) => {
          d.counts = [];
          d.countsError = why(err);
        }),
      get(`/projects/${id}/functions`, 900)
        .then((f) => {
          d.functions = Array.isArray(f) ? f.filter(Boolean) : [];
          d.functionsError = '';
        })
        .catch((err) => {
          d.functions = [];
          d.functionsError = why(err);
        }),
    );
  }
  detail.set(id, d);
  await Promise.all(jobs);
}

function tiles(p, d) {
  const box = document.getElementById('health');
  if (p.status === 'INACTIVE')
    return box.replaceChildren(
      el('li', 'msg', 'Paused: restore the project to check its services.'),
    );
  if (d?.healthError) return box.replaceChildren(el('li', 'msg', d.healthError));
  const byName = new Map((d?.health ?? []).map((h) => [h?.name, h]));
  box.replaceChildren(
    ...SERVICES.filter(([key]) => byName.has(key)).map(([key, label]) => {
      const h = byName.get(key);
      const [text, tone] =
        HEALTH[h.status] ??
        (h.healthy ? ['Healthy', 'ok'] : [String(h.status ?? 'Unknown'), 'bad']);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.title = h.error ? String(h.error) : text;
      li.append(
        dot,
        el('span', 'name', label),
        el('span', 'sub', h.error ? String(h.error) : text),
      );
      return li;
    }),
  );
  if (box.children.length === 0) box.replaceChildren(el('li', 'msg', 'Checking services…'));
}

function counts(d) {
  const rows = (d?.counts ?? []).map((r) => ({
    t: typeof r.timestamp === 'number' ? r.timestamp : Date.parse(String(r.timestamp ?? '')),
    sums: KINDS.map(([k]) => Number(r[k]) || 0),
  }));
  rows.sort((a, b) => (a.t || 0) - (b.t || 0));
  const totals = KINDS.map((_, i) => rows.reduce((s, r) => s + r.sums[i], 0));
  const all = totals.reduce((a, b) => a + b, 0);
  document.getElementById('api-label').textContent = d?.countsError
    ? `API requests: ${d.countsError}`
    : `API requests, ${String(dash.props.interval ?? 'last 24 hours').toLowerCase()} · ${numbers.format(all)} in all`;
  document.getElementById('totals').replaceChildren(
    ...KINDS.map(([, label], i) => {
      const box = el('div');
      box.append(el('dt', '', label), el('dd', '', numbers.format(totals[i])));
      return box;
    }),
  );
  const svg = document.getElementById('chart');
  const w = 300;
  const h = 60;
  const values = rows.map((r) => r.sums.reduce((a, b) => a + b, 0));
  const max = Math.max(...values, 1);
  const bw = w / Math.max(values.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    values.length ? `API requests per period, up to ${numbers.format(max)}` : 'No API requests yet',
  );
  svg.replaceChildren(
    ...values.map((v, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = v > 0 ? Math.max((v / max) * (h - 2), 1.5) : 0;
      bar.setAttribute('x', (i * bw + 0.5).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 1, 0.5).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute('class', v === max ? 'bar hi' : 'bar');
      return bar;
    }),
  );
}

function functions(d) {
  const list = [...(d?.functions ?? [])].sort(
    (a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0),
  );
  document.getElementById('fn-label').textContent = d?.functionsError
    ? `Edge functions: ${d.functionsError}`
    : `Edge functions · ${list.length}`;
  const box = document.getElementById('functions');
  if (list.length === 0)
    return box.replaceChildren(el('li', 'msg', d?.functionsError ? '' : 'No edge functions.'));
  box.replaceChildren(
    ...list.map((f) => {
      const tone = f.status === 'ACTIVE' ? 'ok' : f.status === 'THROTTLED' ? 'warn' : 'off';
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(f.name ?? f.slug ?? 'function'))),
        el('span', 'side', Number(f.version) > 0 ? `v${Number(f.version)}` : ''),
        el(
          'span',
          'sub',
          [
            String(f.status ?? '').toLowerCase(),
            f.verify_jwt === false ? 'no JWT check' : 'JWT checked',
            Number(f.updated_at) > 0 ? `updated ${ago(Number(f.updated_at))}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

function renderDetail() {
  const p = projects.find((x) => ref(x) === picked);
  if (!p) return;
  const [label, tone] = statusOf(p);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(p.name ?? picked);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const version = String(p.database?.version ?? '');
  document.getElementById('specs').textContent = [
    String(p.region ?? ''),
    version ? `Postgres ${version}` : '',
    String(p.organization_slug ?? ''),
    picked,
  ]
    .filter(Boolean)
    .join(' · ');
  const d = detail.get(picked);
  tiles(p, d);
  counts(d);
  functions(d);
}

function render() {
  const healthy = projects.filter((p) => p.status === 'ACTIVE_HEALTHY').length;
  document.getElementById('summary').textContent = `${healthy} of ${projects.length} healthy`;
  if (projects.length === 0) {
    document.getElementById('name').textContent = 'No projects on this account';
    return;
  }
  picker.replaceChildren(
    ...projects.map((p) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(ref(p) === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = statusOf(p)[1];
      button.append(
        dot,
        priv(el('span', 'name', String(p.name ?? ref(p)))),
        el('span', 'side', statusOf(p)[0]),
      );
      button.addEventListener('click', async () => {
        picked = ref(p);
        render();
        await loadDetail(p, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/projects');
    projects = (Array.isArray(data) ? data : []).filter((p) => p && (p.ref || p.id));
    projects.sort(
      (a, b) =>
        RANK[statusOf(a)[1]] - RANK[statusOf(b)[1]] || String(a.name).localeCompare(String(b.name)),
    );
    if (!projects.some((p) => ref(p) === picked)) picked = projects[0] ? ref(projects[0]) : '';
    const p = projects.find((x) => ref(x) === picked);
    if (p) await loadDetail(p, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
