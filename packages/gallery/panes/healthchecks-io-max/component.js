// Every 10 minutes: your Healthchecks.io checks; every 20 minutes the picked check's status
// changes (30 days) and logged pings. Pause and Resume post to the API after a second click.
const API = 'https://healthchecks.io/api/v3';
const AUTH = { 'x-api-key': '{{secrets.HC_KEY}}' };
const STATUS = {
  down: ['Down', 'bad', 0],
  grace: ['Late', 'warn', 1],
  up: ['Up', 'ok', 3],
  new: ['New', 'info', 2],
  paused: ['Paused', 'off', 4],
};
const PINGS = {
  success: ['Success', 'ok'],
  start: ['Started', 'info'],
  fail: ['Failure', 'bad'],
  log: ['Log', 'off'],
  ign: ['Ignored', 'off'],
};
const WINDOW = 30 * 86400;
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const rows = document.getElementById('rows');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let checks = [];
let picked = '';
let tab = 'pings';
const detail = new Map();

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
  dash.log('Healthchecks.io call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Healthchecks.io API key in settings.';
  return err.code ? `Could not reach Healthchecks.io (${String(err.code)}).` : String(err.message);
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

function period(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s % 86400 === 0) return s === 86400 ? 'daily' : `every ${s / 86400} days`;
  if (s % 3600 === 0) return s === 3600 ? 'hourly' : `every ${s / 3600} h`;
  return `every ${Math.round(s / 60)} min`;
}

function length(s) {
  if (!Number.isFinite(s)) return '';
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

const statusOf = (c) => STATUS[c?.status] ?? [String(c?.status ?? 'Unknown'), 'off', 5];
const idOf = (c) => String(c.uuid ?? c.unique_key ?? '');

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Healthchecks.io answered ${res.status}.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadDetail(c, force) {
  const id = idOf(c);
  const known = detail.get(id);
  if (!force && known && Date.now() - known.at < 1200000) return;
  const [flips, pings] = await Promise.allSettled([
    get(`/checks/${encodeURIComponent(id)}/flips/?seconds=${WINDOW}`),
    c.uuid
      ? get(`/checks/${encodeURIComponent(c.uuid)}/pings/`)
      : Promise.reject(new Error('read-only')),
  ]);
  detail.set(id, {
    at: Date.now(),
    flips:
      flips.status === 'fulfilled' && Array.isArray(flips.value) ? flips.value.filter(Boolean) : [],
    flipsError:
      flips.status === 'rejected'
        ? flips.reason.code
          ? why(flips.reason)
          : String(flips.reason.message)
        : '',
    pings:
      pings.status === 'fulfilled' && Array.isArray(pings.value?.pings)
        ? pings.value.pings.filter(Boolean)
        : [],
    pingsError:
      pings.status === 'rejected'
        ? c.uuid
          ? pings.reason.code
            ? why(pings.reason)
            : String(pings.reason.message)
          : 'The ping log needs a full-access API key.'
        : '',
  });
}

/** Up and down spans over the window, oldest first, from the flips and the current status. */
function spans(c, flips) {
  const end = Date.now();
  const start = end - WINDOW * 1000;
  const list = flips
    .map((f) => ({ t: Date.parse(String(f.timestamp ?? '')), up: Number(f.up) === 1 }))
    .filter((f) => Number.isFinite(f.t) && f.t >= start)
    .sort((a, b) => a.t - b.t);
  let up = list.length ? !list[0].up : c.status !== 'down';
  let from = start;
  const out = [];
  for (const f of list) {
    out.push({ from, to: f.t, up });
    from = f.t;
    up = f.up;
  }
  out.push({ from, to: end, up });
  return { start, end, spans: out };
}

function timeline(c, d) {
  const svg = document.getElementById('timeline');
  const { start, end, spans: list } = spans(c, d?.flips ?? []);
  const w = 300;
  const total = end - start;
  const down = list.filter((s) => !s.up).reduce((sum, s) => sum + (s.to - s.from), 0);
  const uptime = 100 - (down / total) * 100;
  svg.setAttribute('viewBox', `0 0 ${w} 14`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', `Up ${uptime.toFixed(2)}% of the last 30 days`);
  svg.replaceChildren(
    ...list.map((s) => {
      const r = document.createElementNS(SVG_NS, 'rect');
      const x = ((s.from - start) / total) * w;
      r.setAttribute('x', x.toFixed(2));
      r.setAttribute('width', Math.max(((s.to - s.from) / total) * w, s.up ? 0 : 1.5).toFixed(2));
      r.setAttribute('y', '0');
      r.setAttribute('height', '14');
      r.setAttribute('class', s.up ? 'up' : 'down');
      return r;
    }),
  );
  const downs = list.filter((s) => !s.up).length;
  document.getElementById('uptime-label').textContent =
    d?.flipsError ||
    `Last 30 days · ${uptime.toFixed(2)}% up · ${downs} ${downs === 1 ? 'outage' : 'outages'}${down ? `, ${length(down / 1000)} down` : ''}`;
}

/** Pings come newest first; a success after a start gets the time between them. */
function pingRows(d) {
  if (d?.pingsError) return [el('li', 'msg', d.pingsError)];
  if (!d?.pings.length) return [el('li', 'msg', 'No pings logged yet.')];
  return d.pings.slice(0, 50).map((p) => {
    const [label, tone] = PINGS[p.type] ?? [String(p.type ?? 'Ping'), 'off'];
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = tone;
    const took = Number(p.duration);
    li.append(
      dot,
      el(
        'span',
        'name',
        `${label}${Number.isFinite(took) && took > 0 ? ` after ${length(took)}` : ''}`,
      ),
      el('span', 'side', ago(p.date)),
      el(
        'span',
        'sub',
        [
          Number(p.n) > 0 ? `#${Number(p.n)}` : '',
          p.scheme ? `${String(p.method ?? '')} ${String(p.scheme)}`.trim() : '',
          p.remote_addr ? `from ${String(p.remote_addr)}` : '',
          p.exitstatus !== undefined && p.exitstatus !== null ? `exit ${String(p.exitstatus)}` : '',
          p.ua ? String(p.ua).split(' ')[0] : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    li.lastElementChild.dataset.dashPrivate = '';
    return li;
  });
}

function flipRows(d) {
  if (d?.flipsError) return [el('li', 'msg', d.flipsError)];
  const list = [...(d?.flips ?? [])].sort((a, b) =>
    String(b.timestamp).localeCompare(String(a.timestamp)),
  );
  if (!list.length) return [el('li', 'msg', 'No status changes in 30 days.')];
  return list.map((f, i) => {
    const up = Number(f.up) === 1;
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = up ? 'ok' : 'bad';
    const next = i > 0 ? Date.parse(String(list[i - 1].timestamp)) : Date.now();
    const lasted = (next - Date.parse(String(f.timestamp))) / 1000;
    li.append(
      dot,
      el('span', 'name', up ? 'Back up' : 'Went down'),
      el('span', 'side', ago(f.timestamp)),
      el('span', 'sub', `${up ? 'up' : 'down'} for ${length(lasted)}${i === 0 ? ' so far' : ''}`),
    );
    return li;
  });
}

async function act(c, verb, button) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${verb} ${String(c.name || 'this check')}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/checks/${encodeURIComponent(c.uuid)}/${verb}`, {
      method: 'POST',
      headers: AUTH,
    });
    if (res.ok) {
      const updated = /** @type {any} */ (await res.json().catch(() => null));
      if (updated?.status) Object.assign(c, { status: updated.status });
      note.textContent =
        verb === 'pause'
          ? 'Paused. A new ping resumes it.'
          : 'Resumed; it is new until its next ping.';
    } else note.textContent = `Healthchecks.io answered ${res.status}.`;
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

function renderDetail() {
  const c = checks.find((x) => idOf(x) === picked);
  if (!c) return;
  const [label, tone] = statusOf(c);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(c.name || c.slug || 'Unnamed check');
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('specs').textContent = [
    c.schedule ? `cron ${String(c.schedule)} ${String(c.tz ?? '')}`.trim() : period(c.timeout),
    Number(c.grace) > 0 ? `grace ${length(Number(c.grace))}` : '',
    c.last_ping ? `last ping ${ago(c.last_ping)}` : 'never pinged',
    c.next_ping && c.status !== 'paused'
      ? `next due ${new Date(String(c.next_ping)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : '',
    Number(c.n_pings) > 0 ? `${Number(c.n_pings)} pings in all` : '',
    c.desc ? String(c.desc) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const d = detail.get(picked);
  timeline(c, d);
  rows.replaceChildren(...(tab === 'pings' ? pingRows(d) : flipRows(d)));
  const actions = document.getElementById('actions');
  if (!c.uuid)
    return actions.replaceChildren(el('span', 'msg', 'Pause and resume need a full-access key.'));
  const verb = c.status === 'paused' ? 'resume' : 'pause';
  const button = el('button', 'act', verb === 'pause' ? 'Pause' : 'Resume');
  button.type = 'button';
  button.addEventListener('click', () => act(c, verb, button));
  actions.replaceChildren(button);
}

function render() {
  const count = (s) => checks.filter((c) => c.status === s).length;
  document.getElementById('summary').textContent = [
    count('down') ? `${count('down')} down` : '',
    count('grace') ? `${count('grace')} late` : '',
    `${count('up')} up`,
  ]
    .filter(Boolean)
    .join(' · ');
  if (checks.length === 0) {
    document.getElementById('name').textContent = 'No checks in this project';
    return;
  }
  picker.replaceChildren(
    ...checks.map((c) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(idOf(c) === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = statusOf(c)[1];
      button.append(
        dot,
        priv(el('span', 'name', String(c.name || c.slug || 'Unnamed'))),
        el('span', 'side', ago(c.last_ping)),
      );
      button.addEventListener('click', async () => {
        picked = idOf(c);
        note.textContent = '';
        render();
        await loadDetail(c, false);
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
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'pings';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    renderDetail();
  });

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/checks/');
    checks = (Array.isArray(data.checks) ? data.checks : []).filter((c) => c && idOf(c));
    checks.sort(
      (a, b) => statusOf(a)[2] - statusOf(b)[2] || String(a.name).localeCompare(String(b.name)),
    );
    if (!checks.some((c) => idOf(c) === picked)) picked = checks[0] ? idOf(checks[0]) : '';
    const c = checks.find((x) => idOf(x) === picked);
    if (c) await loadDetail(c, false);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
