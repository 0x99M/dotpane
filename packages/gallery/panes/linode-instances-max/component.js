// Every 10 minutes: your Linodes; every 20 minutes the picked one's 24-hour stats and monthly
// transfer; hourly: the account balance. Reboot, Shut down and Boot post after a second click.
const API = 'https://api.linode.com/v4';
const AUTH = { authorization: 'Bearer {{secrets.LINODE_TOKEN}}' };
const STATUS = {
  running: ['Running', 'ok'],
  offline: ['Offline', 'bad'],
  stopped: ['Stopped', 'bad'],
  booting: ['Booting', 'warn'],
  rebooting: ['Rebooting', 'warn'],
  shutting_down: ['Shutting down', 'warn'],
  provisioning: ['Provisioning', 'warn'],
  migrating: ['Migrating', 'warn'],
  rebuilding: ['Rebuilding', 'warn'],
  cloning: ['Cloning', 'warn'],
  restoring: ['Restoring', 'warn'],
  resizing: ['Resizing', 'warn'],
  busy: ['Busy', 'warn'],
  deleting: ['Deleting', 'off'],
  billing_suspension: ['Suspended', 'bad'],
};
const ACTIONS = { reboot: 'Reboot', shutdown: 'Shut down', boot: 'Boot' };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const dollars = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
let linodes = [];
let picked = null;
let balanceAt = 0;
const stats = new Map();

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
  dash.log('Linode call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Linode token in settings.';
  return err.code ? `Could not reach Linode (${String(err.code)}).` : String(err.message);
}

const statusOf = (l) => STATUS[l?.status] ?? [String(l?.status ?? 'Unknown'), 'off'];
const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/u.test(ip);
const points = (a) => (Array.isArray(a) ? a : []).map((p) => Number(p?.[1]) || 0);
const bits = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)} Mbit/s` : `${Math.round(v / 1e3)} kbit/s`);

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) {
    const body = /** @type {any} */ (await res.json().catch(() => null));
    const reason = String(body?.errors?.[0]?.reason ?? '');
    throw new Error(reason || `Linode answered ${res.status} for ${path.split('?')[0]}.`);
  }
  return /** @type {Promise<any>} */ (res.json());
}

async function loadBalance() {
  if (Date.now() - balanceAt < 3600000) return;
  balanceAt = Date.now();
  try {
    const a = await get('/account', 3600);
    const balance = Number(a.balance);
    const accrued = Number(a.balance_uninvoiced);
    document.getElementById('balance').textContent = [
      Number.isFinite(accrued) ? `${dollars.format(accrued)} accrued this month` : '',
      Number.isFinite(balance)
        ? balance < 0
          ? `credit ${dollars.format(-balance)}`
          : `balance ${dollars.format(balance)}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  } catch (err) {
    dash.log(err.code ? why(err) : String(err.message));
  }
}

async function loadStats(id, force) {
  const known = stats.get(id);
  if (!force && known && Date.now() - known.at < 1200000) return;
  const [s, t] = await Promise.allSettled([
    get(`/linode/instances/${encodeURIComponent(id)}/stats`, 300),
    get(`/linode/instances/${encodeURIComponent(id)}/transfer`, 1800),
  ]);
  const data = s.status === 'fulfilled' ? s.value : {};
  stats.set(id, {
    at: Date.now(),
    cpu: points(data.cpu),
    in: points(data.netv4?.in),
    out: points(data.netv4?.out),
    io: points(data.io?.io),
    transfer: t.status === 'fulfilled' ? t.value : null,
    error:
      s.status === 'rejected' ? (s.reason.code ? why(s.reason) : String(s.reason.message)) : '',
  });
}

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

async function act(l, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of document.querySelectorAll('#actions button'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${ACTIONS[kind].toLowerCase()}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/linode/instances/${encodeURIComponent(l.id)}/${kind}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: '{}',
    });
    note.textContent = res.ok
      ? `${ACTIONS[kind]} sent to ${String(l.label)}.`
      : `Linode answered ${res.status}. The token needs Linodes read/write.`;
  } catch (err) {
    note.textContent = why(err);
  }
  renderDetail();
}

function renderDetail() {
  const l = linodes.find((x) => x.id === picked);
  if (!l) return;
  const [label, tone] = statusOf(l);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(l.label ?? l.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const ip = (Array.isArray(l.ipv4) ? l.ipv4 : []).find(
    (a) => typeof a === 'string' && !isPrivate(a),
  );
  document.getElementById('specs').textContent = [
    String(l.region ?? ''),
    String(l.type ?? ''),
    Number(l.specs?.vcpus) > 0 ? `${Number(l.specs.vcpus)} vCPU` : '',
    Number(l.specs?.memory) > 0 ? memory(Number(l.specs.memory)) : '',
    Number(l.specs?.disk) > 0 ? `${Math.round(Number(l.specs.disk) / 1024)} GB disk` : '',
    l.image ? String(l.image).replace(/^linode\//u, '') : '',
    ip ? String(ip) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const m = stats.get(l.id) ?? { cpu: [], in: [], out: [], io: [], transfer: null, error: '' };
  const vcpus = Math.max(Number(l.specs?.vcpus) || 1, 1);
  const cpu = m.cpu.map((v) => v / vcpus);
  const avg = cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : 0;
  document.getElementById('cpu-label').textContent =
    m.error ||
    (cpu.length
      ? `CPU, last 24 hours · average ${avg.toFixed(1)}% · peak ${Math.max(...cpu).toFixed(1)}%`
      : 'CPU: no data yet');
  draw(
    document.getElementById('cpu'),
    cpu,
    [],
    cpu.length ? `CPU over 24 hours, average ${avg.toFixed(1)}%` : 'No CPU data',
    100,
  );
  const peak = (a) => (a.length ? Math.max(...a) : 0);
  document.getElementById('net-label').textContent =
    m.in.length + m.out.length
      ? `Public IPv4 · in up to ${bits(peak(m.in))} (area) · out up to ${bits(peak(m.out))} (line)`
      : 'Public IPv4 network: no data yet';
  draw(
    document.getElementById('net'),
    m.in,
    m.out,
    `Network over 24 hours, in up to ${bits(peak(m.in))}, out up to ${bits(peak(m.out))}`,
  );
  document.getElementById('io-label').textContent = m.io.length
    ? `Disk IO · up to ${peak(m.io).toFixed(0)} blocks/s`
    : 'Disk IO: no data yet';
  draw(
    document.getElementById('io'),
    m.io,
    [],
    `Disk IO over 24 hours, up to ${peak(m.io).toFixed(0)} blocks per second`,
  );

  const t = m.transfer;
  const usedGb = (Number(t?.used) || 0) / 1e9;
  const quota = Number(t?.quota) || 0;
  document.getElementById('transfer-label').textContent = t
    ? `Network transfer this month · ${usedGb.toFixed(1)} GB of ${quota} GB${Number(t.billable) > 0 ? ` · ${Number(t.billable)} GB billable` : ''}`
    : 'Network transfer this month: not available';
  const fill = document.getElementById('transfer');
  fill.style.width = `${quota ? Math.min((usedGb / quota) * 100, 100).toFixed(2) : 0}%`;
  fill.className = quota && usedGb / quota > 0.9 ? 'fill bad' : 'fill';

  const kinds =
    l.status === 'running' ? ['reboot', 'shutdown'] : l.status === 'offline' ? ['boot'] : [];
  document.getElementById('actions').replaceChildren(
    ...kinds.map((kind) => {
      const button = el('button', 'act', ACTIONS[kind]);
      button.type = 'button';
      button.addEventListener('click', () => act(l, kind, button));
      return button;
    }),
  );
}

function render() {
  if (linodes.length === 0) {
    document.getElementById('name').textContent = 'No Linodes on this account';
    return;
  }
  picker.replaceChildren(
    ...linodes.map((l) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(l.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = statusOf(l)[1];
      button.append(
        dot,
        priv(el('span', 'name', String(l.label ?? l.id))),
        el('span', 'side', String(l.region ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = l.id;
        note.textContent = '';
        render();
        await loadStats(l.id, false);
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
    const data = await get('/linode/instances?page_size=100');
    linodes = (Array.isArray(data.data) ? data.data : []).filter((l) => l && l.id);
    linodes.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'));
    if (!linodes.some((l) => l.id === picked)) picked = linodes[0]?.id ?? null;
    await Promise.all([loadBalance(), picked !== null ? loadStats(picked, false) : null]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
