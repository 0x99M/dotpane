// Every 10 minutes: your DigitalOcean droplets; every 20 minutes: the picked droplet's CPU and
// public bandwidth for 6 hours (monitoring API); hourly: the month-to-date balance. Power cycle posts an action.
const API = 'https://api.digitalocean.com/v2';
const AUTH = { authorization: 'Bearer {{secrets.DO_TOKEN}}' };
const STATUS = {
  active: ['Running', 'ok'],
  new: ['Creating', 'warn'],
  off: ['Off', 'bad'],
  archive: ['Archived', 'off'],
};
const WINDOW = 6 * 3600;

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const cycle = /** @type {HTMLButtonElement} */ (document.getElementById('cycle'));
const dollars = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
let droplets = [];
let picked = null;
const metrics = new Map();
let balanceAt = 0;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An area line chart in a 300 × 80 box, scaled to the values; the SVG stretches to its width. */
function lineChart(svg, values, label) {
  const w = 300;
  const h = 80;
  const max = Math.max(...values, 1);
  const x = (i) => (values.length < 2 ? w : (i / (values.length - 1)) * w);
  const y = (v) => h - 2 - (v / max) * (h - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', values.length > 0 ? `${d} L${w},${h} L0,${h} Z` : '');
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('class', 'line');
  line.setAttribute('d', d);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(area, line);
}

/** Inbound as an area, outbound as a line, on one scale. */
function dualChart(svg, inbound, outbound, label) {
  lineChart(svg, inbound, label);
  const w = 300;
  const h = 80;
  const max = Math.max(...inbound, ...outbound, 0.001);
  const scale = (values) =>
    values
      .map(
        (v, i) =>
          `${i ? 'L' : 'M'}${((i / Math.max(values.length - 1, 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 6)).toFixed(1)}`,
      )
      .join(' ');
  const [area, line] = svg.children;
  area.setAttribute('d', inbound.length > 0 ? `${scale(inbound)} L${w},${h} L0,${h} Z` : '');
  line.setAttribute('d', scale(outbound));
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dot(tone) {
  const node = el('span', 'dot');
  node.dataset.tone = tone;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('DigitalOcean call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your DigitalOcean token in settings.';
  return `Could not reach DigitalOcean (${String(err.code ?? 'bad answer')}).`;
}

const statusOf = (d) => STATUS[d?.status] ?? [String(d?.status ?? 'Unknown'), 'off'];
const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);
const series = (data) => (Array.isArray(data?.data?.result) ? data.data.result : []);

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) throw new Error(`DigitalOcean answered ${res.status} for ${path.split('?')[0]}.`);
  return /** @type {Promise<any>} */ (res.json());
}

/** CPU % per interval from cumulative seconds per mode: 1 − Δidle / Δall. */
function cpuPercent(result) {
  const byTime = new Map();
  for (const s of result)
    for (const [t, v] of Array.isArray(s?.values) ? s.values : []) {
      const row = byTime.get(t) ?? { all: 0, idle: 0 };
      const n = Number.parseFloat(v) || 0;
      row.all += n;
      if (s.metric?.mode === 'idle') row.idle += n;
      byTime.set(t, row);
    }
  const rows = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const all = rows[i].all - rows[i - 1].all;
    const idle = rows[i].idle - rows[i - 1].idle;
    if (all > 0) out.push(Math.min(Math.max((1 - idle / all) * 100, 0), 100));
  }
  return out;
}

async function loadMetrics(id, force) {
  const known = metrics.get(id);
  if (!force && known && Date.now() - known.at < 1200000) return;
  const end = Math.floor(Date.now() / 1000);
  const range = `host_id=${encodeURIComponent(id)}&start=${end - WINDOW}&end=${end}`;
  const bw = (direction) =>
    get(
      `/monitoring/metrics/droplet/bandwidth?${range}&interface=public&direction=${direction}`,
      300,
    );
  try {
    const [cpu, inbound, outbound] = await Promise.all([
      get(`/monitoring/metrics/droplet/cpu?${range}`, 300),
      bw('inbound'),
      bw('outbound'),
    ]);
    const values = (data) =>
      (series(data)[0]?.values ?? []).map((p) => Number.parseFloat(p?.[1]) || 0);
    metrics.set(id, {
      at: Date.now(),
      cpu: cpuPercent(series(cpu)),
      inbound: values(inbound),
      outbound: values(outbound),
    });
  } catch (err) {
    metrics.set(id, {
      at: Date.now(),
      cpu: [],
      inbound: [],
      outbound: [],
      error: err.code ? why(err) : String(err.message),
    });
  }
}

async function loadBalance() {
  if (Date.now() - balanceAt < 3600000) return;
  try {
    const b = await get('/customers/my/balance', 3600);
    balanceAt = Date.now();
    const usage = Number.parseFloat(b.month_to_date_usage);
    const balance = Number.parseFloat(b.month_to_date_balance);
    document.getElementById('balance').textContent = [
      Number.isFinite(usage) ? `${dollars.format(usage)} used this month` : '',
      Number.isFinite(balance) ? `balance ${dollars.format(balance)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  } catch (err) {
    dash.log(err.code ? why(err) : String(err.message));
  }
}

function renderDetail() {
  const d = droplets.find((x) => x.id === picked);
  if (!d) return;
  const [label, tone] = statusOf(d);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(d.name ?? 'Droplet');
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const ip = (Array.isArray(d.networks?.v4) ? d.networks.v4 : []).find(
    (n) => n?.type === 'public',
  )?.ip_address;
  document.getElementById('specs').textContent = [
    String(d.region?.name ?? d.region?.slug ?? ''),
    String(d.size_slug ?? ''),
    Number(d.vcpus) > 0 ? `${Number(d.vcpus)} vCPU` : '',
    Number(d.memory) > 0 ? memory(Number(d.memory)) : '',
    ip ? String(ip) : '',
    Number(d.size?.price_monthly) > 0 ? `${dollars.format(Number(d.size.price_monthly))}/mo` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const m = metrics.get(d.id) ?? { cpu: [], inbound: [], outbound: [] };
  const avg = m.cpu.length > 0 ? m.cpu.reduce((a, b) => a + b, 0) / m.cpu.length : 0;
  document.getElementById('cpu-label').textContent =
    m.error ??
    (m.cpu.length > 0
      ? `CPU, last 6 hours · average ${avg.toFixed(1)}% · peak ${Math.max(...m.cpu).toFixed(1)}%`
      : 'CPU: no data yet (is the metrics agent installed?)');
  lineChart(
    document.getElementById('cpu'),
    m.cpu,
    m.cpu.length > 0 ? `CPU use over 6 hours, average ${avg.toFixed(1)}%` : 'No CPU data',
  );
  const peak = (a) => (a.length > 0 ? Math.max(...a) : 0);
  document.getElementById('bw-label').textContent =
    m.inbound.length + m.outbound.length > 0
      ? `Public bandwidth, 6 hours · in up to ${peak(m.inbound).toFixed(2)} Mbps · out up to ${peak(m.outbound).toFixed(2)} Mbps`
      : 'Public bandwidth: no data yet';
  dualChart(
    document.getElementById('bw'),
    m.inbound,
    m.outbound,
    `Public bandwidth over 6 hours, inbound up to ${peak(m.inbound).toFixed(2)} Mbps, outbound up to ${peak(m.outbound).toFixed(2)} Mbps`,
  );

  cycle.disabled = d.status !== 'active' && d.status !== 'off';
  cycle.dataset.armed = 'false';
  cycle.textContent = 'Power cycle';
}

function render() {
  if (!droplets.some((d) => d.id === picked)) picked = droplets[0]?.id ?? null;
  if (droplets.length === 0) {
    document.getElementById('name').textContent = 'No droplets on this account';
    cycle.hidden = true;
  }
  picker.replaceChildren(
    ...droplets.map((d) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(d.id === picked));
      button.append(
        dot(statusOf(d)[1]),
        priv(el('span', 'name', String(d.name ?? 'Droplet'))),
        el('span', 'side', String(d.region?.slug ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = d.id;
        render();
        await loadMetrics(d.id, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

cycle.addEventListener('click', async () => {
  const d = droplets.find((x) => x.id === picked);
  if (!d) return;
  if (cycle.dataset.armed !== 'true') {
    cycle.dataset.armed = 'true';
    cycle.textContent = `Click again to power cycle ${String(d.name ?? '')}`;
    return;
  }
  cycle.disabled = true;
  cycle.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/droplets/${encodeURIComponent(d.id)}/actions`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'power_cycle' }),
    });
    cycle.dataset.armed = 'false';
    cycle.disabled = false;
    cycle.textContent = res.ok
      ? 'Power cycle started'
      : `Failed (${res.status}) · check the token's update access`;
  } catch (err) {
    cycle.disabled = false;
    cycle.dataset.armed = 'false';
    cycle.textContent = why(err);
  }
});

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/droplets?per_page=100');
    droplets = (Array.isArray(data.droplets) ? data.droplets : []).filter(
      (d) => d && d.id !== undefined,
    );
    render();
    if (picked !== null) await loadMetrics(picked, false);
    await loadBalance();
    renderDetail();
  } catch (err) {
    show(err.code ? why(err) : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
