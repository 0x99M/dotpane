// Every 10 minutes: your Neon projects and the branches of the chosen one, with size, parent,
// default and protected marks. A blank organization uses the first one the key can see.
const API = 'https://console.neon.tech/api/v2';
const AUTH = { authorization: 'Bearer {{secrets.NEON_KEY}}', accept: 'application/json' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const select = /** @type {HTMLSelectElement} */ (document.getElementById('project'));
let org = { id: '', at: 0 };
let chosen = '';
let projects = [];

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
  if (!Number.isFinite(v) || v <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(v) / Math.log(1024)), units.length - 1);
  return `${(v / 1024 ** i).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) throw new Error(`Neon answered ${res.status}. Check the API key and IDs.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function orgId() {
  const typed = String(dash.props.org ?? '').trim();
  if (typed) return typed;
  if (Date.now() - org.at < 3600000) return org.id;
  try {
    const data = await get('/users/me/organizations', 3600);
    const orgs = Array.isArray(data.organizations) ? data.organizations : [];
    org = { id: String(orgs[0]?.id ?? ''), at: Date.now() };
  } catch {
    org = { id: '', at: Date.now() };
  }
  return org.id;
}

function render(project, branches) {
  const total = branches.reduce((sum, b) => sum + (Number(b.logical_size) || 0), 0);
  document.getElementById('summary').textContent =
    `${branches.length} ${branches.length === 1 ? 'branch' : 'branches'} · ${bytes(total) || '0 B'}`;
  if (branches.length === 0) return list.replaceChildren(el('li', 'msg', 'No branches.'));
  const names = new Map(branches.map((b) => [b.id, b.name]));
  branches.sort(
    (a, b) =>
      Number(b.default) - Number(a.default) ||
      String(b.updated_at).localeCompare(String(a.updated_at)),
  );
  list.replaceChildren(
    ...branches.map((b) => {
      const li = el('li');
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
      li.append(dot, name, el('span', 'side', bytes(b.logical_size)));
      const hours = (Number(b.compute_time_seconds) || 0) / 3600;
      const parts = [
        b.parent_id && names.has(b.parent_id) ? `from ${String(names.get(b.parent_id))}` : '',
        b.updated_at ? `changed ${ago(b.updated_at)}` : '',
        hours > 0 ? `${hours.toFixed(1)} compute h` : '',
        b.expires_at ? `expires ${new Date(String(b.expires_at)).toLocaleDateString()}` : '',
      ];
      li.append(
        el('span', 'sub', parts.filter(Boolean).join(' · ') || String(project.region_id ?? '')),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const id = await orgId();
    const data = await get(`/projects?limit=100${id ? `&org_id=${encodeURIComponent(id)}` : ''}`);
    projects = (Array.isArray(data.projects) ? data.projects : []).filter((p) => p?.id);
    if (projects.length === 0) {
      list.replaceChildren();
      return show('No Neon projects here. Check the organization ID.');
    }
    const typed = String(dash.props.project ?? '').trim();
    if (!projects.some((p) => p.id === chosen)) chosen = typed || projects[0].id;
    const project = projects.find((p) => p.id === chosen) ?? projects[0];
    chosen = project.id;
    select.replaceChildren(
      ...projects.map((p) => {
        const option = el('option', '', String(p.name ?? p.id));
        option.value = p.id;
        option.selected = p.id === chosen;
        return option;
      }),
    );
    const branches = await get(`/projects/${encodeURIComponent(project.id)}/branches`);
    render(
      project,
      (Array.isArray(branches.branches) ? branches.branches : []).filter((b) => b?.id),
    );
  } catch (err) {
    dash.log('Neon call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Neon API key in settings.');
    show(err.code ? `Could not reach Neon (${String(err.code)}).` : String(err.message));
  }
}

select.addEventListener('change', () => {
  chosen = select.value;
  load();
});
dash.refresh(600, load);
dash.onProps(() => {
  chosen = '';
  load();
});
