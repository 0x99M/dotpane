// Asks the Fly.io Machines API every 5 minutes for the Machines of one app and lists each with
// its state, region, CPU and memory, image tag and failing checks. A blank app picks the org's first.
const API = 'https://api.machines.dev/v1';
const AUTH = { authorization: 'Bearer {{secrets.FLY_TOKEN}}' };
const STATES = {
  started: ['Started', 'ok'],
  stopped: ['Stopped', 'off'],
  suspended: ['Suspended', 'info'],
  created: ['Created', 'warn'],
  starting: ['Starting', 'warn'],
  stopping: ['Stopping', 'warn'],
  replacing: ['Replacing', 'warn'],
  updating: ['Updating', 'warn'],
  launching: ['Launching', 'warn'],
  destroying: ['Destroying', 'warn'],
  destroyed: ['Destroyed', 'off'],
  failed: ['Failed', 'bad'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let firstApp = { org: '', name: '', at: 0 };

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

const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);

function size(guest) {
  const cpus = Number(guest?.cpus);
  const kind = String(guest?.cpu_kind ?? 'shared');
  const parts = [Number.isFinite(cpus) && cpus > 0 ? `${kind}-cpu-${cpus}x` : ''];
  if (Number(guest?.memory_mb) > 0) parts.push(memory(Number(guest.memory_mb)));
  return parts.filter(Boolean).join(' · ');
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) {
    const hint = res.status === 404 ? ' Check the app name.' : ' Check the token.';
    throw new Error(`Fly.io answered ${res.status}.${hint}`);
  }
  return /** @type {Promise<any>} */ (res.json());
}

async function appName() {
  const typed = String(dash.props.app ?? '').trim();
  if (typed) return typed;
  const org = String(dash.props.org ?? '').trim() || 'personal';
  if (firstApp.org === org && firstApp.name && Date.now() - firstApp.at < 3600000)
    return firstApp.name;
  const data = await get(`/apps?org_slug=${encodeURIComponent(org)}`, 3600);
  const apps = (Array.isArray(data.apps) ? data.apps : []).filter((a) => a?.name);
  apps.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  firstApp = { org, name: apps[0] ? String(apps[0].name) : '', at: Date.now() };
  return firstApp.name;
}

function render(app, machines) {
  document.getElementById('title').textContent = app;
  const started = machines.filter((m) => m.state === 'started').length;
  const regions = new Set(machines.map((m) => m.region).filter(Boolean)).size;
  document.getElementById('summary').textContent =
    `${started} of ${machines.length} started · ${regions} ${regions === 1 ? 'region' : 'regions'}`;
  if (machines.length === 0)
    return list.replaceChildren(el('li', 'msg', 'This app has no Machines.'));
  const order = (m) => (m.state === 'started' ? 1 : m.state === 'failed' ? 0 : 2);
  machines.sort((a, b) => order(a) - order(b) || String(a.name).localeCompare(String(b.name)));
  list.replaceChildren(
    ...machines.map((m) => {
      const [label, tone] = STATES[m.state] ?? [String(m.state ?? 'Unknown'), 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        el('span', 'name', String(m.name ?? m.id ?? 'Machine')),
        el('span', 'side', `${label} · ${String(m.region ?? '')}`),
      );
      const checks = Array.isArray(m.checks) ? m.checks : [];
      const failing = checks.filter((c) => c && c.status !== 'passing').length;
      const tag = m.image_ref?.tag
        ? `${String(m.image_ref.repository ?? '')}:${m.image_ref.tag}`
        : '';
      const parts = [
        size(m.config?.guest),
        tag,
        checks.length ? `${checks.length - failing}/${checks.length} checks passing` : '',
        m.updated_at ? `changed ${ago(m.updated_at)}` : '',
      ];
      const sub = el('span', 'sub', parts.filter(Boolean).join(' · '));
      if (failing > 0) {
        const chip = el('span', 'chip', `${failing} failing`);
        chip.dataset.tone = 'bad';
        sub.prepend(chip, ' ');
      }
      li.append(sub);
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const app = await appName();
    if (!app) {
      list.replaceChildren();
      return show('No apps in this organization. Set an app name in settings.');
    }
    const data = await get(`/apps/${encodeURIComponent(app)}/machines`);
    render(
      app,
      (Array.isArray(data) ? data : []).filter((m) => m && m.id),
    );
  } catch (err) {
    dash.log('Fly.io call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Fly.io token in settings.');
    show(err.code ? `Could not reach Fly.io (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
