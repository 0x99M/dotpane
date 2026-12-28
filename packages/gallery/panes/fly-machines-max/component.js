// Every 10 minutes: the apps of a Fly.io organization and the Machines of the picked app, with
// state, region, size, checks and last event. Start and Stop post to the Machines API after a second click.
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

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
let apps = [];
let picked = '';
const machines = new Map();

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
  dash.log('Fly.io call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Fly.io token in settings.';
  return err.code ? `Could not reach Fly.io (${String(err.code)}).` : String(err.message);
}

function ago(value) {
  const t = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);
const stateOf = (m) => STATES[m?.state] ?? [String(m?.state ?? 'Unknown'), 'off'];

function size(guest) {
  const cpus = Number(guest?.cpus);
  const parts = [
    Number.isFinite(cpus) && cpus > 0 ? `${String(guest.cpu_kind ?? 'shared')}-cpu-${cpus}x` : '',
    Number(guest?.memory_mb) > 0 ? memory(Number(guest.memory_mb)) : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) throw new Error(`Fly.io answered ${res.status}. Check the token and organization.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadMachines(app, force) {
  const known = machines.get(app);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`/apps/${encodeURIComponent(app)}/machines`);
    machines.set(app, {
      at: Date.now(),
      list: (Array.isArray(data) ? data : []).filter((m) => m && m.id),
    });
  } catch (err) {
    machines.set(app, { at: Date.now(), list: [], error: why(err) });
  }
}

function regionChips(list) {
  const byRegion = new Map();
  for (const m of list) {
    const r = String(m.region ?? '?');
    const row = byRegion.get(r) ?? { all: 0, up: 0 };
    row.all += 1;
    if (m.state === 'started') row.up += 1;
    byRegion.set(r, row);
  }
  return [...byRegion.entries()]
    .sort((a, b) => b[1].all - a[1].all)
    .map(([region, row]) => {
      const chip = el('span', 'chip', `${region} · ${row.up}/${row.all} started`);
      chip.dataset.tone = row.up === row.all ? 'ok' : row.up === 0 ? 'off' : 'warn';
      return chip;
    });
}

async function act(app, m, verb, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of document.querySelectorAll('.machines button'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${verb}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(
      `${API}/apps/${encodeURIComponent(app)}/machines/${encodeURIComponent(m.id)}/${verb}`,
      { method: 'POST', headers: AUTH },
    );
    button.dataset.armed = 'false';
    button.textContent = res.ok
      ? `${verb === 'start' ? 'Start' : 'Stop'} sent`
      : `Failed (${res.status})`;
    if (res.ok)
      setTimeout(async () => {
        await loadMachines(app, true);
        renderDetail();
      }, 4000);
  } catch (err) {
    button.dataset.armed = 'false';
    button.disabled = false;
    button.textContent = why(err);
  }
}

function machineRow(app, m) {
  const [label, tone] = stateOf(m);
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = tone;
  const main = el('span', 'name', String(m.name ?? m.id));
  const chip = el('span', 'chip', label);
  chip.dataset.tone = tone;
  li.append(dot, main, chip);
  const checks = Array.isArray(m.checks) ? m.checks.filter(Boolean) : [];
  const failing = checks.filter((c) => c.status !== 'passing');
  const events = Array.isArray(m.events) ? m.events.filter(Boolean) : [];
  const ms = (e) =>
    (typeof e.timestamp === 'number' ? e.timestamp : Date.parse(String(e.timestamp))) || 0;
  const last = events.sort((a, b) => ms(b) - ms(a))[0];
  const parts = [
    String(m.region ?? ''),
    size(m.config?.guest),
    m.image_ref?.tag ? String(m.image_ref.tag) : '',
    checks.length ? `${checks.length - failing.length}/${checks.length} checks passing` : '',
    last ? `${String(last.type ?? 'event')} by ${String(last.source ?? '?')} ${ago(ms(last))}` : '',
  ];
  const sub = el('span', 'sub', parts.filter(Boolean).join(' · '));
  li.append(sub);
  if (failing.length > 0) {
    const out = failing.map((c) => `${String(c.name ?? 'check')}: ${String(c.output ?? c.status)}`);
    li.append(el('span', 'sub bad', out.join(' · ')));
  }
  const verb =
    m.state === 'started'
      ? 'stop'
      : m.state === 'stopped' || m.state === 'suspended'
        ? 'start'
        : '';
  if (verb) {
    const button = el('button', 'act', verb === 'start' ? 'Start' : 'Stop');
    button.type = 'button';
    button.addEventListener('click', () => act(app, m, verb, button));
    const wrap = el('span', 'sub');
    wrap.append(button);
    li.append(wrap);
  }
  return li;
}

function renderDetail() {
  const app = apps.find((a) => a.name === picked);
  const box = document.getElementById('machines');
  if (!app) return;
  const data = machines.get(picked) ?? { list: [] };
  const list = [...data.list];
  document.getElementById('name').textContent = String(app.name);
  const started = list.filter((m) => m.state === 'started').length;
  const count = document.getElementById('count');
  count.textContent = `${started} of ${list.length} started`;
  count.dataset.tone = list.length && started === list.length ? 'ok' : started ? 'warn' : 'off';
  document.getElementById('regions').replaceChildren(...regionChips(list));
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (list.length === 0) return box.replaceChildren(el('li', 'msg', 'This app has no Machines.'));
  const rank = (m) => (m.state === 'failed' ? 0 : m.state === 'started' ? 1 : 2);
  list.sort((a, b) => rank(a) - rank(b) || String(a.region).localeCompare(String(b.region)));
  box.replaceChildren(...list.map((m) => machineRow(picked, m)));
}

function render() {
  const total = apps.reduce((sum, a) => sum + (Number(a.machine_count) || 0), 0);
  document.getElementById('summary').textContent =
    `${apps.length} ${apps.length === 1 ? 'app' : 'apps'} · ${total} machines`;
  if (apps.length === 0) {
    document.getElementById('name').textContent = 'No apps in this organization';
    return;
  }
  picker.replaceChildren(
    ...apps.map((a) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(a.name === picked));
      const known = machines.get(a.name)?.list;
      const tone = !known
        ? 'off'
        : known.some((m) => m.state === 'failed')
          ? 'bad'
          : known.some((m) => m.state === 'started')
            ? 'ok'
            : 'off';
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      button.append(
        dot,
        el('span', 'name', String(a.name)),
        el('span', 'side', String(Number(a.machine_count) || 0)),
      );
      button.addEventListener('click', async () => {
        picked = String(a.name);
        render();
        await loadMachines(picked, false);
        render();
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
    const org = String(dash.props.org ?? '').trim() || 'personal';
    const data = await get(`/apps?org_slug=${encodeURIComponent(org)}`, 300);
    apps = (Array.isArray(data.apps) ? data.apps : []).filter((a) => a?.name);
    apps.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (!apps.some((a) => a.name === picked)) picked = apps[0] ? String(apps[0].name) : '';
    if (picked) await loadMachines(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
