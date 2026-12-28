// Every 10 minutes: your Hyperping monitors with their SLA for the chosen period and the latest
// outages. A picked monitor shows a downtime timeline (report fetched at most every 30 minutes)
// and can be paused or resumed after a second click.
const API = 'https://api.hyperping.io';
const AUTH = { authorization: 'Bearer {{secrets.HYPERPING_TOKEN}}' };
const PERIODS = { '24 hours': 1, '7 days': 7, '30 days': 30 };
const SVG = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const outageList = document.getElementById('view-outages');
const msg = document.getElementById('msg');
const chart = document.getElementById('chart');
const toggle = /** @type {HTMLButtonElement} */ (document.getElementById('toggle'));
const actMsg = document.getElementById('act-msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
let monitors = [];
let outages = [];
let summary = new Map();
let picked = null;
let tab = 'monitors';
let disarm = 0;
const reports = new Map();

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

function dot(tone) {
  const node = el('span', 'dot');
  node.dataset.tone = tone;
  return node;
}

function chip(label, tone) {
  const node = el('span', 'chip', label);
  node.dataset.tone = tone;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const days = () => PERIODS[String(dash.props.period)] ?? 7;
const periodName = () => (days() === 1 ? 'last 24 hours' : `last ${days()} days`);

/** The report window, its end rounded to 10 minutes so repeated asks can share a cache. */
function windowNow() {
  const to = Math.floor(Date.now() / 600000) * 600000;
  return { from: to - days() * 86400000, to };
}

function range() {
  const { from, to } = windowNow();
  const f = encodeURIComponent(new Date(from).toISOString());
  return `from=${f}&to=${encodeURIComponent(new Date(to).toISOString())}`;
}

function lasted(seconds) {
  const s = Math.max(Number(seconds) || 0, 0);
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function when(time) {
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** @returns {[string, string, number]} label, tone, sort rank */
function stateOf(m) {
  if (m.paused) return ['Paused', 'off', 2];
  if (m.status === 'down') return ['Down', 'bad', 0];
  if (m.status === 'up') return ['Up', 'ok', 1];
  return ['Pending', 'off', 3];
}

function every(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  return s < 60 ? `every ${s} s` : `every ${lasted(s)}`;
}

function percent(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(n >= 99.995 ? 0 : 2)}%` : '–';
}

function why(err) {
  dash.log('Hyperping call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Hyperping API token in settings.';
  return `Could not reach Hyperping (${String(err.code ?? 'bad answer')}).`;
}

async function loadReport(uuid) {
  const key = `${uuid}|${days()}`;
  const known = reports.get(key);
  if (known && Date.now() - known.at < 1800000) return;
  reports.set(key, { at: Date.now(), value: known?.value ?? null });
  try {
    const res = await dash.fetch(
      `${API}/v2/reporting/monitor-reports/${encodeURIComponent(uuid)}?${range()}`,
      { headers: AUTH, cache: 600 },
    );
    if (!res.ok) {
      reports.set(key, { at: Date.now(), value: known?.value ?? null, failed: true });
      if (picked === uuid) renderDetail();
      return dash.log('Hyperping report answered', res.status);
    }
    const data = /** @type {any} */ (await res.json());
    reports.set(key, { at: Date.now(), value: data && typeof data === 'object' ? data : null });
    if (picked === uuid) renderDetail();
  } catch (err) {
    reports.set(key, { at: Date.now(), value: known?.value ?? null, failed: true });
    if (picked === uuid) renderDetail();
    dash.log(why(err));
  }
}

function drawTimeline(details) {
  const { from, to } = windowNow();
  const span = to - from;
  const base = document.createElementNS(SVG, 'rect');
  base.setAttribute('class', 'base');
  base.setAttribute('x', '0');
  base.setAttribute('y', '4');
  base.setAttribute('width', '1000');
  base.setAttribute('height', '22');
  const bars = details.flatMap((d) => {
    const start = Math.max(Date.parse(d.startDate), from);
    const endRaw = d.endDate ? Date.parse(d.endDate) : Date.now();
    const end = Math.min(Number.isFinite(endRaw) ? endRaw : Date.now(), to);
    if (!Number.isFinite(start) || end <= from || start >= to) return [];
    const x = ((start - from) / span) * 1000;
    const bar = document.createElementNS(SVG, 'rect');
    bar.setAttribute('class', 'down');
    bar.setAttribute('x', x.toFixed(1));
    bar.setAttribute('y', '0');
    bar.setAttribute('width', Math.max(((end - start) / span) * 1000, 3).toFixed(1));
    bar.setAttribute('height', '30');
    return [bar];
  });
  chart.replaceChildren(base, ...bars);
  chart.setAttribute(
    'aria-label',
    `Downtime timeline, ${periodName()}: ${bars.length} ${bars.length === 1 ? 'outage' : 'outages'}`,
  );
  document.getElementById('axis-from').textContent = when(from);
}

function renderDetail() {
  const m = monitors.find((x) => x.uuid === picked);
  toggle.hidden = !m;
  if (!m) return;
  const [label, tone] = stateOf(m);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(m.name || m.url || 'Monitor');
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const regions = Array.isArray(m.regions) ? m.regions.length : 0;
  document.getElementById('where').textContent = [
    String(m.url ?? ''),
    String(m.protocol ?? '').toUpperCase(),
    every(m.check_frequency),
    regions ? `${regions} ${regions === 1 ? 'region' : 'regions'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const entry = reports.get(`${m.uuid}|${days()}`);
  const report = entry?.value;
  const brief = summary.get(m.uuid);
  const src = report ?? brief;
  document.getElementById('sla').textContent = src ? percent(src.sla) : '–';
  document.getElementById('downtime').textContent = src ? lasted(src.outages?.totalDowntime) : '–';
  document.getElementById('count').textContent = src
    ? String(Number(src.outages?.count) || 0)
    : '–';
  document.getElementById('mttr').textContent =
    src && Number(src.outages?.count) > 0 ? lasted(src.mttr) : '–';
  document.getElementById('chart-title').textContent = `Downtime, ${periodName()}`;

  const details = Array.isArray(report?.outages?.details) ? report.outages.details : [];
  const ongoing = outages
    .filter((o) => o.monitor?.uuid === m.uuid && !o.isResolved)
    .map((o) => ({ startDate: o.startDate, endDate: null, duration: Number(o.durationMs) / 1000 }));
  const all = [...ongoing, ...details];
  drawTimeline(all);
  const events = document.getElementById('events');
  if (!report)
    events.replaceChildren(
      el('li', 'msg', entry?.failed ? 'Report not available right now.' : 'Loading the report…'),
    );
  else if (all.length === 0)
    events.replaceChildren(el('li', 'msg', `No downtime, ${periodName()}.`));
  else
    events.replaceChildren(
      ...all
        .slice()
        .sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate))
        .slice(0, 8)
        .map((d) => {
          const li = el('li');
          const open = !d.endDate;
          li.append(
            dot(open ? 'bad' : 'warn'),
            el('span', '', when(Date.parse(d.startDate)) || 'Unknown start'),
            el('span', 'side', open ? 'ongoing' : lasted(d.duration)),
          );
          return li;
        }),
    );

  if (toggle.dataset.armed !== 'true' && !toggle.disabled)
    toggle.textContent = m.paused ? 'Resume monitor' : 'Pause monitor';
  void loadReport(m.uuid);
}

function renderMonitors() {
  monitors.sort((x, y) => stateOf(x)[2] - stateOf(y)[2]);
  if (!monitors.some((m) => m.uuid === picked)) picked = monitors[0]?.uuid ?? null;
  if (monitors.length === 0) document.getElementById('name').textContent = 'No monitors yet';
  picker.replaceChildren(
    ...monitors.map((m) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(m.uuid === picked));
      const brief = summary.get(m.uuid);
      button.append(
        dot(stateOf(m)[1]),
        priv(el('span', 'name', String(m.name || m.url || 'Monitor'))),
        el('span', 'side', brief ? percent(brief.sla) : stateOf(m)[0]),
      );
      button.addEventListener('click', () => {
        if (picked !== m.uuid) resetToggle();
        picked = m.uuid;
        renderMonitors();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

function resetToggle() {
  clearTimeout(disarm);
  toggle.dataset.armed = 'false';
  toggle.disabled = false;
  actMsg.textContent = '';
}

async function flip() {
  const m = monitors.find((x) => x.uuid === picked);
  if (!m) return;
  const pause = !m.paused;
  if (toggle.dataset.armed !== 'true') {
    toggle.dataset.armed = 'true';
    toggle.textContent = pause ? 'Click again to pause' : 'Click again to resume';
    clearTimeout(disarm);
    disarm = setTimeout(() => {
      resetToggle();
      renderDetail();
    }, 5000);
    return;
  }
  clearTimeout(disarm);
  toggle.disabled = true;
  toggle.textContent = pause ? 'Pausing…' : 'Resuming…';
  try {
    const res = await dash.fetch(`${API}/v1/monitors/${encodeURIComponent(m.uuid)}`, {
      method: 'PUT',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: pause }),
    });
    resetToggle();
    if (!res.ok) {
      actMsg.textContent = `Hyperping answered ${res.status}. Nothing changed.`;
    } else {
      const data = /** @type {any} */ (await res.json().catch(() => null));
      const fresh = data && data.uuid === m.uuid ? data : { ...m, paused: pause };
      monitors = monitors.map((x) => (x.uuid === m.uuid ? fresh : x));
      actMsg.textContent = pause ? 'Paused.' : 'Resumed.';
    }
  } catch (err) {
    resetToggle();
    actMsg.textContent = why(err);
  }
  render();
}

function renderOutages() {
  if (outages.length === 0)
    return outageList.replaceChildren(el('li', 'msg', 'No outages recorded.'));
  const sorted = outages
    .slice()
    .sort(
      (a, b) =>
        Number(Boolean(a.isResolved)) - Number(Boolean(b.isResolved)) ||
        Date.parse(b.startDate) - Date.parse(a.startDate),
    );
  outageList.replaceChildren(
    ...sorted.map((o) => {
      const started = Date.parse(o.startDate);
      const acked = !o.isResolved && Boolean(o.acknowledgedAt);
      const [label, tone] = o.isResolved
        ? ['Resolved', 'ok']
        : acked
          ? ['Acknowledged', 'warn']
          : ['Ongoing', 'bad'];
      const li = el('li');
      li.append(
        dot(tone),
        priv(el('span', 'name', String(o.monitor?.name || o.description || 'Manual incident'))),
        chip(label, tone),
      );
      const length = o.isResolved
        ? `lasted ${lasted(Number(o.durationMs) / 1000)}`
        : `for ${lasted((Date.now() - started) / 1000)}`;
      const code = Number(o.statusCode) > 0 ? `HTTP ${o.statusCode}` : '';
      const where = o.detectedLocation ? `seen from ${String(o.detectedLocation)}` : '';
      const number = Number(o.incidentNumber) > 0 ? `INC-${o.incidentNumber}` : '';
      li.append(
        priv(
          el(
            'span',
            'sub',
            [number, String(o.description ?? ''), code, where].filter(Boolean).join(' · '),
          ),
        ),
        el('span', 'sub', `Started ${ago(started)}, ${length}`),
      );
      return li;
    }),
  );
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-monitors').hidden = tab !== 'monitors';
  outageList.hidden = tab !== 'outages';
  const down = monitors.filter((m) => stateOf(m)[0] === 'Down').length;
  const open = outages.filter((o) => !o.isResolved).length;
  document.getElementById('counts').textContent =
    `${monitors.length} monitors · ${down} down · ${open} ongoing`;
  renderMonitors();
  renderOutages();
}

async function load() {
  msg.hidden = true;
  try {
    const [mRes, rRes, oRes] = await Promise.all([
      dash.fetch(`${API}/v1/monitors`, { headers: AUTH }),
      dash.fetch(`${API}/v2/reporting/monitor-reports?${range()}`, { headers: AUTH, cache: 600 }),
      dash.fetch(`${API}/v2/outages?status=all&page=0`, { headers: AUTH }),
    ]);
    if (mRes.status === 401 || mRes.status === 403)
      return show(`Hyperping answered ${mRes.status}. Check the API token in settings.`);
    if (!mRes.ok) return show(`Hyperping answered ${mRes.status}. Trying again in 10 minutes.`);
    const monitorData = /** @type {any} */ (await mRes.json());
    monitors = Array.isArray(monitorData) ? monitorData.filter((m) => m && m.uuid) : [];
    if (rRes.ok) {
      const reportData = /** @type {any} */ (await rRes.json());
      const list = Array.isArray(reportData?.monitors) ? reportData.monitors : [];
      summary = new Map(list.filter((r) => r && r.uuid).map((r) => [r.uuid, r]));
    } else dash.log('Hyperping reports answered', rRes.status);
    if (oRes.ok) {
      const outageData = /** @type {any} */ (await oRes.json());
      outages = Array.isArray(outageData?.outages) ? outageData.outages.filter(Boolean) : [];
    } else show(`Hyperping answered ${oRes.status} for outages.`);
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'monitors';
    render();
  });
toggle.addEventListener('click', () => void flip());

dash.refresh(600, load);
dash.onProps(load);
