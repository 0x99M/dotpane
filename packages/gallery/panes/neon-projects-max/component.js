// Every 15 minutes: the picked Neon project's usage this period, its branches, computes and last
// 20 operations; the project list itself is re-read hourly. A blank org uses the key's first one.
const API = 'https://console.neon.tech/api/v2';
const AUTH = { authorization: 'Bearer {{secrets.NEON_KEY}}', accept: 'application/json' };
const OPS = {
  finished: 'ok',
  failed: 'bad',
  error: 'bad',
  running: 'warn',
  scheduling: 'warn',
  cancelling: 'warn',
  cancelled: 'off',
  skipped: 'off',
};

const picker = document.getElementById('picker');
const rows = document.getElementById('rows');
const msg = document.getElementById('msg');
let org = { key: '', id: '', at: 0 };
let projects = [];
let projectsAt = 0;
let picked = '';
let tab = 'branches';
const cache = new Map();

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
  dash.log('Neon call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Neon API key in settings.';
  return err.code ? `Could not reach Neon (${String(err.code)}).` : String(err.message);
}

function ago(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function bytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(v) / Math.log(1024)), units.length - 1);
  return `${(v / 1024 ** i).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

const hours = (s) => `${((Number(s) || 0) / 3600).toFixed(1)} h`;
const words = (s) =>
  String(s ?? '')
    .replace(/_/gu, ' ')
    .replace(/^\w/u, (c) => c.toUpperCase());

async function get(path, ttl) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache: ttl });
  if (!res.ok) throw new Error(`Neon answered ${res.status}. Check the API key and organization.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function orgId() {
  const typed = String(dash.props.org ?? '').trim();
  if (typed) return typed;
  if (org.key === 'auto' && Date.now() - org.at < 3600000) return org.id;
  try {
    const data = await get('/users/me/organizations', 3600);
    org = { key: 'auto', id: String(data.organizations?.[0]?.id ?? ''), at: Date.now() };
  } catch {
    org = { key: 'auto', id: '', at: Date.now() };
  }
  return org.id;
}

async function loadProject(id, force) {
  const known = cache.get(id);
  if (!force && known && Date.now() - known.at < 900000) return;
  const p = encodeURIComponent(id);
  try {
    const [detail, branches, endpoints, operations] = await Promise.all([
      get(`/projects/${p}`),
      get(`/projects/${p}/branches`),
      get(`/projects/${p}/endpoints`),
      get(`/projects/${p}/operations?limit=20`),
    ]);
    const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
    cache.set(id, {
      at: Date.now(),
      project: detail.project ?? {},
      branches: list(branches.branches),
      endpoints: list(endpoints.endpoints),
      operations: list(operations.operations),
    });
  } catch (err) {
    cache.set(id, {
      at: Date.now(),
      project: {},
      branches: [],
      endpoints: [],
      operations: [],
      error: why(err),
    });
  }
}

function statTiles(p) {
  const tiles = [
    ['Compute', hours(p.compute_time_seconds)],
    ['Active', hours(p.active_time_seconds)],
    ['Storage', bytes(p.synthetic_storage_size)],
    ['Written', bytes(p.written_data_bytes)],
    ['Transfer', bytes(p.data_transfer_bytes)],
  ];
  document.getElementById('stats').replaceChildren(
    ...tiles.map(([label, value]) => {
      const box = el('div');
      box.append(el('dt', '', label), el('dd', '', value));
      return box;
    }),
  );
}

function branchRows(data) {
  const max = Math.max(...data.branches.map((b) => Number(b.logical_size) || 0), 1);
  const list = [...data.branches].sort(
    (a, b) => (Number(b.logical_size) || 0) - (Number(a.logical_size) || 0),
  );
  return list.map((b) => {
    const li = el('li', 'sized');
    const dot = el('span', 'dot');
    dot.dataset.tone =
      b.current_state === 'ready' ? 'ok' : b.current_state === 'init' ? 'warn' : 'off';
    const name = el('span', 'name', String(b.name ?? b.id));
    for (const [flag, label, tone] of [
      [b.default, 'default', 'ok'],
      [b.protected, 'protected', 'info'],
    ])
      if (flag) {
        const chip = el('span', 'chip', label);
        chip.dataset.tone = tone;
        name.append(' ', chip);
      }
    const bar = el('span', 'meter');
    const fill = el('span', b.default ? 'fill hi' : 'fill');
    fill.style.width = `${Math.max(((Number(b.logical_size) || 0) / max) * 100, 1).toFixed(1)}%`;
    bar.append(fill);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${String(b.name)}: ${bytes(b.logical_size)}`);
    li.append(dot, name, el('span', 'side', bytes(b.logical_size)), bar);
    li.append(
      el(
        'span',
        'sub',
        [
          `${hours(b.compute_time_seconds)} compute`,
          `written ${bytes(b.written_data_bytes)}`,
          b.updated_at ? `changed ${ago(b.updated_at)}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function computeRows(data) {
  const names = new Map(data.branches.map((b) => [b.id, b.name]));
  if (data.endpoints.length === 0) return [el('li', 'msg', 'No computes.')];
  return data.endpoints.map((e) => {
    const li = el('li');
    const dot = el('span', 'dot');
    const state = String(e.current_state ?? '');
    dot.dataset.tone = e.disabled
      ? 'bad'
      : state === 'active'
        ? 'ok'
        : state === 'init'
          ? 'warn'
          : 'off';
    const min = Number(e.autoscaling_limit_min_cu);
    const max = Number(e.autoscaling_limit_max_cu);
    li.append(
      dot,
      el(
        'span',
        'name',
        `${String(names.get(e.branch_id) ?? e.branch_id ?? '')} · ${e.type === 'read_only' ? 'read replica' : 'primary'}`,
      ),
      el('span', 'side', Number.isFinite(min) && Number.isFinite(max) ? `${min}–${max} CU` : ''),
      el(
        'span',
        'sub',
        [
          e.disabled ? 'disabled' : state || 'unknown',
          state === 'active' && e.started_at ? `up since ${ago(e.started_at)}` : '',
          state === 'idle' && e.suspended_at ? `suspended ${ago(e.suspended_at)}` : '',
          Number(e.suspend_timeout_seconds) > 0
            ? `sleeps after ${Math.round(Number(e.suspend_timeout_seconds) / 60)} min`
            : '',
          String(e.id ?? ''),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function operationRows(data) {
  const names = new Map(data.branches.map((b) => [b.id, b.name]));
  if (data.operations.length === 0) return [el('li', 'msg', 'No operations yet.')];
  return data.operations.map((o) => {
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = OPS[o.status] ?? 'off';
    const ms = Number(o.total_duration_ms);
    li.append(
      dot,
      el(
        'span',
        'name',
        `${words(o.action)}${names.has(o.branch_id) ? ` · ${String(names.get(o.branch_id))}` : ''}`,
      ),
      el('span', 'side', ago(o.created_at)),
      el(
        'span',
        'sub',
        [
          String(o.status ?? ''),
          Number.isFinite(ms) && ms > 0
            ? ms >= 1000
              ? `${(ms / 1000).toFixed(1)} s`
              : `${ms} ms`
            : '',
          Number(o.failures_count) > 0 ? `${Number(o.failures_count)} failures` : '',
          o.error ? String(o.error) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function renderDetail() {
  const summary = projects.find((p) => p.id === picked);
  const data = cache.get(picked);
  if (!summary) return;
  const p = { ...summary, ...(data?.project ?? {}) };
  document.getElementById('name').textContent = String(p.name ?? p.id);
  document.getElementById('pg').textContent =
    Number(p.pg_version) > 0 ? `Postgres ${Number(p.pg_version)}` : '';
  const d = p.default_endpoint_settings ?? {};
  document.getElementById('specs').textContent = [
    String(p.region_id ?? '').replace(/^aws-|^azure-/u, ''),
    Number.isFinite(Number(d.autoscaling_limit_max_cu))
      ? `${Number(d.autoscaling_limit_min_cu)}–${Number(d.autoscaling_limit_max_cu)} CU`
      : '',
    Number(p.history_retention_seconds) > 0
      ? `restore window ${Math.round(Number(p.history_retention_seconds) / 3600)} h`
      : '',
    p.compute_last_active_at ? `last active ${ago(p.compute_last_active_at)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  statTiles(p);
  const start = Date.parse(String(p.consumption_period_start ?? ''));
  const reset = Date.parse(String(p.quota_reset_at ?? p.consumption_period_end ?? ''));
  document.getElementById('period').textContent = [
    Number.isFinite(start)
      ? `Usage since ${new Date(start).toLocaleDateString()}`
      : 'Usage this period',
    Number.isFinite(reset) && reset > Date.now()
      ? `resets in ${Math.ceil((reset - Date.now()) / 86400000)} d`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (!data) return rows.replaceChildren(el('li', 'msg', 'Loading…'));
  if (data.error) return rows.replaceChildren(el('li', 'msg', data.error));
  rows.replaceChildren(
    ...(tab === 'branches'
      ? branchRows(data)
      : tab === 'computes'
        ? computeRows(data)
        : operationRows(data)),
  );
}

function render() {
  document.getElementById('summary').textContent =
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`;
  if (projects.length === 0) {
    document.getElementById('name').textContent = 'No projects here';
    return;
  }
  picker.replaceChildren(
    ...projects.map((p) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(p.id === picked));
      const dot = el('span', 'dot');
      const active = Date.now() - Date.parse(String(p.compute_last_active_at ?? '')) < 900000;
      dot.dataset.tone = active ? 'ok' : 'off';
      button.append(
        dot,
        el('span', 'name', String(p.name ?? p.id)),
        el('span', 'side', String(p.region_id ?? '').replace(/^aws-|^azure-/u, '')),
      );
      button.addEventListener('click', async () => {
        picked = p.id;
        render();
        await loadProject(p.id, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'branches';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    renderDetail();
  });

async function load(force) {
  msg.hidden = true;
  try {
    if (force || Date.now() - projectsAt > 3600000) {
      const id = await orgId();
      const data = await get(
        `/projects?limit=100${id ? `&org_id=${encodeURIComponent(id)}` : ''}`,
        300,
      );
      projects = (Array.isArray(data.projects) ? data.projects : []).filter((p) => p?.id);
      projectsAt = Date.now();
    }
    if (!projects.some((p) => p.id === picked)) picked = projects[0]?.id ?? '';
    if (picked) await loadProject(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(900, () => load(false));
dash.onProps(() => {
  org = { key: '', id: '', at: 0 };
  load(true);
});
