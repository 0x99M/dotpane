// Every 5 minutes: your Better Stack Uptime monitors and the last 30 days of incidents. A picked
// monitor shows its 30-day availability (fetched at most hourly); ongoing incidents can be acknowledged.
const API = 'https://uptime.betterstack.com/api';
const AUTH = { authorization: 'Bearer {{secrets.BETTERSTACK_TOKEN}}' };
const STATUS = {
  down: ['Down', 'bad', 0],
  validating: ['Recovering', 'warn', 1],
  up: ['Up', 'ok', 2],
  maintenance: ['Maintenance', 'info', 3],
  pending: ['Pending', 'off', 4],
  paused: ['Paused', 'off', 4],
};

const picker = document.getElementById('picker');
const incidentList = document.getElementById('view-incidents');
const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
let monitors = [];
let incidents = [];
let picked = null;
let tab = 'monitors';
const sla = new Map();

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

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function lasted(seconds) {
  const s = Math.max(Number(seconds) || 0, 0);
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

const day = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
const statusOf = (m) => STATUS[m.attributes?.status] ?? ['Unknown', 'off', 5];
const nameOf = (a) => String(a?.pronounceable_name || a?.name || a?.url || 'Monitor');

function why(err) {
  dash.log('Better Stack call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Better Stack API token in settings.';
  return `Could not reach Better Stack (${String(err.code ?? 'bad answer')}).`;
}

async function loadSla(id) {
  const known = sla.get(id);
  if (known && Date.now() - known.at < 3600000) return;
  try {
    const res = await dash.fetch(
      `${API}/v2/monitors/${encodeURIComponent(id)}/sla?from=${day(30)}&to=${day(0)}`,
      {
        headers: AUTH,
        cache: 3600,
      },
    );
    if (!res.ok) return dash.log('Better Stack SLA answered', res.status);
    const data = /** @type {any} */ (await res.json());
    sla.set(id, { at: Date.now(), value: data.data?.attributes ?? {} });
    renderDetail();
  } catch (err) {
    dash.log(why(err));
  }
}

function renderDetail() {
  const m = monitors.find((x) => x.id === picked);
  if (!m) return;
  const a = m.attributes ?? {};
  const [label, tone] = statusOf(m);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = nameOf(a);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const every = Number(a.check_frequency) > 0 ? `checked every ${lasted(a.check_frequency)}` : '';
  const last = Number.isFinite(Date.parse(a.last_checked_at))
    ? `last ${ago(Date.parse(a.last_checked_at))}`
    : '';
  document.getElementById('where').textContent = [String(a.url ?? ''), every, last]
    .filter(Boolean)
    .join(' · ');
  const s = sla.get(m.id)?.value;
  const availability = Number(s?.availability);
  document.getElementById('availability').textContent = Number.isFinite(availability)
    ? `${availability.toFixed(2)}%`
    : '–';
  document.getElementById('downtime').textContent = s ? lasted(s.total_downtime) : '–';
  document.getElementById('incidents').textContent = s
    ? String(Number(s.number_of_incidents) || 0)
    : '–';
  document.getElementById('longest').textContent = s ? lasted(s.longest_incident) : '–';
  void loadSla(m.id);
}

function renderMonitors() {
  monitors.sort((x, y) => statusOf(x)[2] - statusOf(y)[2]);
  if (!monitors.some((m) => m.id === picked)) picked = monitors[0]?.id ?? null;
  if (monitors.length === 0) document.getElementById('name').textContent = 'No monitors yet';
  picker.replaceChildren(
    ...monitors.map((m) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(m.id === picked));
      button.append(
        dot(statusOf(m)[1]),
        priv(el('span', 'name', nameOf(m.attributes))),
        el('span', 'side', statusOf(m)[0]),
      );
      button.addEventListener('click', () => {
        picked = m.id;
        renderMonitors();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function acknowledge(id, button) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = 'Click again to acknowledge';
    return;
  }
  button.disabled = true;
  button.textContent = 'Acknowledging…';
  const who = String(dash.props.ackName ?? '').trim();
  try {
    const res = await dash.fetch(`${API}/v3/incidents/${encodeURIComponent(id)}/acknowledge`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify(who ? { acknowledged_by: who } : {}),
    });
    if (!res.ok && res.status !== 409) {
      button.disabled = false;
      button.dataset.armed = 'false';
      button.textContent = `Failed (${res.status}) · try again`;
      return;
    }
    await load();
  } catch (err) {
    button.disabled = false;
    button.textContent = why(err);
  }
}

function renderIncidents() {
  if (incidents.length === 0)
    return incidentList.replaceChildren(el('li', 'msg', 'No incidents in the last 30 days.'));
  incidentList.replaceChildren(
    ...incidents.map((i) => {
      const a = i.attributes ?? {};
      const started = Date.parse(a.started_at);
      const resolved = Date.parse(a.resolved_at);
      const acked = Number.isFinite(Date.parse(a.acknowledged_at));
      const [label, tone] = Number.isFinite(resolved)
        ? ['Resolved', 'ok']
        : acked
          ? ['Acknowledged', 'warn']
          : ['Ongoing', 'bad'];
      const li = el('li');
      li.append(dot(tone), priv(el('span', 'name', nameOf(a))), el('span', 'chip', label));
      li.lastChild.dataset.tone = tone;
      const length = Number.isFinite(resolved)
        ? `lasted ${lasted((resolved - started) / 1000)}`
        : `for ${lasted((Date.now() - started) / 1000)}`;
      const by =
        acked && a.acknowledged_by ? ` · acknowledged by ${String(a.acknowledged_by)}` : '';
      li.append(
        el(
          'span',
          'sub',
          `${String(a.cause ?? 'Unknown cause')} · started ${ago(started)}, ${length}${by}`,
        ),
      );
      if (!Number.isFinite(resolved) && !acked) {
        const button = el('button', 'act', 'Acknowledge');
        button.type = 'button';
        button.addEventListener('click', () => void acknowledge(i.id, button));
        li.append(button);
      }
      return li;
    }),
  );
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-monitors').hidden = tab !== 'monitors';
  incidentList.hidden = tab !== 'incidents';
  const down = monitors.filter((m) => m.attributes?.status === 'down').length;
  const open = incidents.filter((i) => !i.attributes?.resolved_at).length;
  document.getElementById('counts').textContent =
    `${down} down · ${open} open ${open === 1 ? 'incident' : 'incidents'}`;
  renderMonitors();
  renderIncidents();
}

async function load() {
  msg.hidden = true;
  try {
    const [mRes, iRes] = await Promise.all([
      dash.fetch(`${API}/v2/monitors?per_page=100`, { headers: AUTH }),
      dash.fetch(`${API}/v3/incidents?from=${day(30)}&to=${day(0)}&per_page=25`, { headers: AUTH }),
    ]);
    if (!mRes.ok) return show(`Better Stack answered ${mRes.status}. Check the API token.`);
    /** @type {any} */
    const monitorData = await mRes.json();
    monitors = (monitorData.data ?? []).filter(Boolean);
    if (iRes.ok) {
      /** @type {any} */
      const incidentData = await iRes.json();
      incidents = (incidentData.data ?? []).filter(Boolean);
    } else show(`Better Stack answered ${iRes.status} for incidents.`);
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

dash.refresh(300, load);
dash.onProps(load);
