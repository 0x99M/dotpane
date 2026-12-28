// Every 10 minutes: your Hetzner Cloud servers; every 20 minutes the picked server's CPU and
// public network metrics. Reboot, shut down, power off and power on post an action after a second click.
const API = 'https://api.hetzner.cloud/v1';
const AUTH = { authorization: 'Bearer {{secrets.HCLOUD_TOKEN}}' };
const STATUS = {
  running: ['Running', 'ok'],
  off: ['Off', 'bad'],
  initializing: ['Initializing', 'warn'],
  starting: ['Starting', 'warn'],
  stopping: ['Stopping', 'warn'],
  migrating: ['Migrating', 'warn'],
  rebuilding: ['Rebuilding', 'warn'],
  deleting: ['Deleting', 'off'],
  unknown: ['Unknown', 'off'],
};
const ACTIONS = {
  reboot: ['Reboot', 'reboot (ACPI)'],
  shutdown: ['Shut down', 'shut down (ACPI)'],
  poweroff: ['Power off', 'cut the power'],
  poweron: ['Power on', 'power on'],
};
const STEPS = { 21600: 120, 86400: 600, 604800: 3600 };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const euros = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' });
let servers = [];
let picked = null;
let range = 86400;
const metrics = new Map();

/** Marks a value that is private to the user, so a shared picture can blur it. */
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
  dash.log('Hetzner call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Hetzner Cloud token in settings.';
  return err.code ? `Could not reach Hetzner (${String(err.code)}).` : String(err.message);
}

const statusOf = (s) => STATUS[s?.status] ?? [String(s?.status ?? 'Unknown'), 'off'];
const gb = (b) => (Number(b) || 0) / 1073741824;

function monthly(s) {
  const prices = Array.isArray(s.server_type?.prices) ? s.server_type.prices : [];
  const here = prices.find((p) => p?.location === s.location?.name) ?? prices[0];
  const value = Number.parseFloat(here?.price_monthly?.gross);
  return Number.isFinite(value) ? value : 0;
}

function rate(bytesPerSecond) {
  const bits = bytesPerSecond * 8;
  return bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} Mbit/s` : `${Math.round(bits / 1e3)} kbit/s`;
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) throw new Error(`Hetzner answered ${res.status} for ${path.split('?')[0]}.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadMetrics(id, force) {
  const key = `${id}:${range}`;
  const known = metrics.get(key);
  if (!force && known && Date.now() - known.at < 1200000) return;
  const end = new Date();
  const start = new Date(end.getTime() - range * 1000);
  const q = `type=cpu,network&start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}&step=${STEPS[range]}`;
  try {
    const data = await get(`/servers/${encodeURIComponent(id)}/metrics?${q}`, 300);
    const series = (name) => {
      const values = data.metrics?.time_series?.[name]?.values;
      return (Array.isArray(values) ? values : []).map((p) => Number.parseFloat(p?.[1]) || 0);
    };
    metrics.set(key, {
      at: Date.now(),
      cpu: series('cpu'),
      in: series('network.0.bandwidth.in'),
      out: series('network.0.bandwidth.out'),
    });
  } catch (err) {
    metrics.set(key, {
      at: Date.now(),
      cpu: [],
      in: [],
      out: [],
      error: err.code ? why(err) : String(err.message),
    });
  }
}

/** Draws an area (first series) and an optional line (second series) on one scale. */
function draw(svg, area, line, label, cap) {
  const w = 300;
  const h = 60;
  const max = cap ?? Math.max(...area, ...line, 1e-9);
  const path = (values) =>
    values
      .map((v, i) => {
        const x = values.length < 2 ? w : (i / (values.length - 1)) * w;
        const y = h - 1 - (Math.min(v, max) / max) * (h - 4);
        return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const a = document.createElementNS(SVG_NS, 'path');
  a.setAttribute('class', 'area');
  a.setAttribute('d', area.length > 1 ? `${path(area)} L${w},${h} L0,${h} Z` : '');
  const l = document.createElementNS(SVG_NS, 'path');
  l.setAttribute('class', 'line');
  l.setAttribute('d', line.length > 1 ? path(line) : area.length > 1 ? path(area) : '');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(a, l);
}

async function act(s, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of document.querySelectorAll('#actions button'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${ACTIONS[kind][1]}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/servers/${encodeURIComponent(s.id)}/actions/${kind}`, {
      method: 'POST',
      headers: AUTH,
    });
    note.textContent = res.ok
      ? `${ACTIONS[kind][0]} sent to ${String(s.name)}.`
      : `Hetzner answered ${res.status}. The token may be read-only.`;
  } catch (err) {
    note.textContent = why(err);
  }
  renderDetail();
}

function renderDetail() {
  const s = servers.find((x) => x.id === picked);
  if (!s) return;
  const [label, tone] = statusOf(s);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(s.name ?? s.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const t = s.server_type ?? {};
  document.getElementById('specs').textContent = [
    `${String(s.location?.city ?? s.location?.name ?? '')}`,
    String(t.name ?? '').toUpperCase(),
    Number(t.cores) > 0
      ? `${Number(t.cores)} ${t.cpu_type === 'dedicated' ? 'dedicated' : 'shared'} vCPU`
      : '',
    Number(t.memory) > 0 ? `${Number(t.memory)} GB` : '',
    Number(s.primary_disk_size) > 0 ? `${Number(s.primary_disk_size)} GB disk` : '',
    s.public_net?.ipv4?.ip ? String(s.public_net.ipv4.ip) : '',
    monthly(s) > 0 ? `${euros.format(monthly(s))}/mo` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const m = metrics.get(`${s.id}:${range}`) ?? { cpu: [], in: [], out: [] };
  const cores = Math.max(Number(t.cores) || 1, 1);
  const cpu = m.cpu.map((v) => v / cores);
  const avg = cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : 0;
  const span = range === 604800 ? '7 days' : range === 86400 ? '24 hours' : '6 hours';
  document.getElementById('cpu-label').textContent =
    m.error ??
    (cpu.length
      ? `CPU, last ${span} · average ${avg.toFixed(1)}% · peak ${Math.max(...cpu).toFixed(1)}%`
      : s.status === 'running'
        ? 'CPU: no data yet'
        : 'CPU: the server is not running');
  draw(
    document.getElementById('cpu'),
    cpu,
    [],
    cpu.length ? `CPU over ${span}, average ${avg.toFixed(1)}%` : 'No CPU data',
    100,
  );
  const peak = (a) => (a.length ? Math.max(...a) : 0);
  document.getElementById('net-label').textContent =
    m.in.length + m.out.length
      ? `Public network · in up to ${rate(peak(m.in))} (area) · out up to ${rate(peak(m.out))} (line)`
      : 'Public network: no data yet';
  draw(
    document.getElementById('net'),
    m.in,
    m.out,
    `Public network over ${span}, in up to ${rate(peak(m.in))}, out up to ${rate(peak(m.out))}`,
  );

  const used = gb(s.outgoing_traffic);
  const included = gb(s.included_traffic);
  document.getElementById('traffic-label').textContent = included
    ? `Outgoing traffic this month · ${used.toFixed(1)} GB of ${Math.round(included / 1024)} TB included · in ${gb(s.ingoing_traffic).toFixed(1)} GB`
    : 'Outgoing traffic this month';
  const fill = document.getElementById('traffic');
  fill.style.width = `${included ? Math.min((used / included) * 100, 100).toFixed(2) : 0}%`;
  fill.className = included && used / included > 0.9 ? 'fill bad' : 'fill hi';

  const kinds =
    s.status === 'running'
      ? ['reboot', 'shutdown', 'poweroff']
      : s.status === 'off'
        ? ['poweron']
        : [];
  document.getElementById('actions').replaceChildren(
    ...kinds.map((kind) => {
      const button = el('button', 'act', ACTIONS[kind][0]);
      button.type = 'button';
      button.addEventListener('click', () => act(s, kind, button));
      return button;
    }),
  );
}

function render() {
  const running = servers.filter((s) => s.status === 'running').length;
  const total = servers.reduce((sum, s) => sum + monthly(s), 0);
  document.getElementById('summary').textContent =
    `${running} of ${servers.length} running · ${euros.format(total)}/mo`;
  if (servers.length === 0) {
    document.getElementById('name').textContent = 'No servers in this project';
    return;
  }
  picker.replaceChildren(
    ...servers.map((s) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(s.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = statusOf(s)[1];
      button.append(
        dot,
        priv(el('span', 'name', String(s.name ?? s.id))),
        el('span', 'side', String(s.location?.name ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = s.id;
        note.textContent = '';
        render();
        await loadMetrics(s.id, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

for (const button of document.querySelectorAll('[data-range]'))
  button.addEventListener('click', async () => {
    range = Number(/** @type {HTMLElement} */ (button).dataset.range) || 86400;
    for (const b of document.querySelectorAll('[data-range]'))
      b.setAttribute('aria-selected', String(b === button));
    if (picked !== null) await loadMetrics(picked, false);
    renderDetail();
  });

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/servers?per_page=50&sort=name');
    servers = (Array.isArray(data.servers) ? data.servers : []).filter((s) => s && s.id);
    servers.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'));
    if (!servers.some((s) => s.id === picked)) picked = servers[0]?.id ?? null;
    render();
    if (picked !== null) {
      await loadMetrics(picked, false);
      renderDetail();
    }
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
