// Every 5 minutes: your Opsgenie alert search, with Ack and Close after a second click. Every 30
// minutes: schedules, who is on call on up to four of them, and the last seven days of alerts.
const HOSTS = {
  'US (api.opsgenie.com)': 'api.opsgenie.com',
  'EU (api.eu.opsgenie.com)': 'api.eu.opsgenie.com',
};
const AUTH = { authorization: 'GenieKey {{secrets.OPSGENIE_API_KEY}}' };
const PRIORITY = { P1: 'bad', P2: 'bad', P3: 'warn', P4: 'info', P5: 'off' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;

const panel = document.getElementById('panel');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let alerts = [];
let more = false;
let week = [];
let weekMore = false;
let oncall = [];
let slowAt = 0;
let slowKey = '';
let filter = '';
let tab = 'alerts';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('Opsgenie call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Opsgenie API key in settings.';
  return err.code ? `Could not reach Opsgenie (${String(err.code)}).` : String(err.message);
}

function dur(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} d`;
}

const age = (iso) => dur(Date.now() - Date.parse(String(iso ?? '')));
const host = () => HOSTS[String(dash.props.region)] ?? 'api.opsgenie.com';
const prio = (a) => (typeof a?.priority === 'string' && a.priority in PRIORITY ? a.priority : 'P3');
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}${path}`, {
    ...init,
    headers: { ...AUTH, ...(init.headers ?? {}) },
  });
  if (res.status === 401 || res.status === 403)
    throw new Error(`Opsgenie answered ${res.status}. Check the key, its access and US/EU.`);
  if (res.status === 422) throw new Error('Opsgenie could not read the search query.');
  if (!res.ok) throw new Error(`Opsgenie answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

const listOf = (data) => (Array.isArray(data?.data) ? data.data : []).filter((a) => a && a.id);

async function loadAlerts() {
  const query = String(dash.props.query ?? '').trim();
  const q = query ? `&query=${encodeURIComponent(query)}` : '';
  const data = await call(`/v2/alerts?limit=100&sort=createdAt&order=desc${q}`);
  alerts = listOf(data);
  more = Boolean(data?.paging?.next);
}

async function loadOnCall() {
  const data = await call('/v2/schedules');
  const wanted = String(dash.props.schedules ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const all = listOf(data).filter((s) => s.enabled !== false);
  const picked = (
    wanted.length ? all.filter((s) => wanted.includes(String(s.name).toLowerCase())) : all
  ).slice(0, 4);
  const results = await Promise.allSettled(
    picked.map((s) => call(`/v2/schedules/${encodeURIComponent(String(s.id))}/on-calls?flat=true`)),
  );
  oncall = picked.map((s, i) => {
    const r = results[i];
    const people =
      r.status === 'fulfilled' && Array.isArray(r.value?.data?.onCallRecipients)
        ? r.value.data.onCallRecipients.map(String)
        : null;
    return { name: String(s.name ?? 'Schedule'), team: String(s.ownerTeam?.name ?? ''), people };
  });
}

async function loadWeek() {
  const since = Date.now() - 7 * DAY;
  const data = await call(
    `/v2/alerts?limit=100&sort=createdAt&order=desc&query=${encodeURIComponent(`createdAt > ${since}`)}`,
  );
  week = listOf(data);
  weekMore = Boolean(data?.paging?.next);
}

async function loadSlow(force) {
  const key = `${host()}|${String(dash.props.schedules ?? '')}`;
  if (!force && key === slowKey && Date.now() - slowAt < 1800000) return;
  slowKey = key;
  slowAt = Date.now();
  const [o, w] = await Promise.allSettled([loadOnCall(), loadWeek()]);
  if (o.status === 'rejected') {
    oncall = [];
    note.textContent = `On call: ${why(o.reason)}`;
  }
  if (w.status === 'rejected') {
    week = [];
    dash.log(why(w.reason));
  }
}

async function act(a, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of panel.querySelectorAll('button.act'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = kind === 'close' ? 'Click to close' : 'Click to ack';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await call(`/v2/alerts/${encodeURIComponent(String(a.id))}/${kind}?identifierType=id`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        source: 'Dotpane',
        note: kind === 'close' ? 'Closed from Dotpane' : 'Acknowledged from Dotpane',
      }),
    });
    if (kind === 'close') {
      a.status = 'closed';
      if (/status\s*:\s*open/iu.test(String(dash.props.query ?? '')))
        alerts = alerts.filter((x) => x !== a);
    } else a.acknowledged = true;
    note.textContent = `${kind === 'close' ? 'Closed' : 'Acknowledged'} #${String(a.tinyId ?? a.id)}. Opsgenie applies it within seconds.`;
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

function alertRows() {
  const shown = alerts
    .filter((a) => !filter || prio(a) === filter)
    .sort(
      (a, b) =>
        prio(a).localeCompare(prio(b)) ||
        (Date.parse(String(b.createdAt)) || 0) - (Date.parse(String(a.createdAt)) || 0),
    );
  if (shown.length === 0)
    return [el('p', 'msg', filter ? `No ${filter} alerts match.` : 'No alerts match. All quiet.')];
  const ul = el('ul', 'list');
  ul.append(
    ...shown.map((a) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = PRIORITY[prio(a)];
      li.append(
        dot,
        el('span', 'name', String(a.message ?? 'Alert')),
        el('span', 'side', age(a.createdAt)),
      );
      const acked = a.acknowledged
        ? `acked${a.report?.acknowledgedBy ? ` by ${String(a.report.acknowledgedBy)}` : ''}`
        : 'not acked';
      li.append(
        el(
          'span',
          'sub',
          [
            a.tinyId ? `#${String(a.tinyId)} ${prio(a)}` : prio(a),
            a.status === 'closed' ? 'closed' : acked,
            a.snoozed ? 'snoozed' : '',
            Number(a.count) > 1 ? `${Number(a.count)}×` : '',
            String(a.source ?? ''),
            (Array.isArray(a.tags) ? a.tags : []).slice(0, 2).map(String).join(' '),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      if (a.status !== 'closed') {
        const row = el('span', 'sub row');
        if (!a.acknowledged) {
          const ack = el('button', 'act', 'Ack');
          ack.type = 'button';
          ack.addEventListener('click', () => act(a, 'acknowledge', ack));
          row.append(ack);
        }
        const close = el('button', 'act', 'Close');
        close.type = 'button';
        close.addEventListener('click', () => act(a, 'close', close));
        row.append(close);
        li.append(row);
      }
      return li;
    }),
  );
  return [ul];
}

function onCallRows() {
  if (oncall.length === 0)
    return [el('p', 'msg', 'No schedules found. The key needs configuration access to read them.')];
  const ul = el('ul', 'list');
  ul.append(
    ...oncall.map((s) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = s.people && s.people.length ? 'ok' : 'off';
      li.append(dot, el('span', 'name', s.name), el('span', 'side', s.team));
      const who =
        s.people === null
          ? 'Could not read this schedule.'
          : s.people.length
            ? s.people.join(', ')
            : 'Nobody on call right now.';
      li.append(el('span', 'sub', who));
      return li;
    }),
  );
  return [ul];
}

function weekView() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - 6 * DAY;
  const days = Array.from({ length: 7 }, (_, i) => ({ t: start + i * DAY, all: 0, high: 0 }));
  for (const a of week) {
    const i = Math.floor((Date.parse(String(a.createdAt)) - start) / DAY);
    if (i >= 0 && i < 7) {
      days[i].all += 1;
      if (prio(a) === 'P1' || prio(a) === 'P2') days[i].high += 1;
    }
  }
  const top = Math.max(1, ...days.map((d) => d.all));
  const chart = svg('svg', {
    viewBox: '0 0 280 100',
    role: 'img',
    'aria-label': `Alerts created per day over the last 7 days: ${days.map((d) => d.all).join(', ')}`,
  });
  days.forEach((d, i) => {
    const x = i * 40 + 6;
    const h = (d.all / top) * 78;
    const hh = (d.high / top) * 78;
    chart.append(
      svg('rect', { x, y: 84 - h, width: 28, height: h, rx: 3, class: 'bar' }),
      svg('rect', { x, y: 84 - hh, width: 28, height: hh, rx: 3, class: 'bar-high' }),
    );
    const label = svg('text', { x: x + 14, y: 97, 'text-anchor': 'middle', class: 'tick' });
    label.textContent = new Date(d.t).toLocaleDateString([], { weekday: 'short' });
    const count = svg('text', { x: x + 14, y: 80 - h, 'text-anchor': 'middle', class: 'tick' });
    count.textContent = d.all ? String(d.all) : '';
    chart.append(label, count);
  });
  const ack = median(week.map((a) => Number(a.report?.ackTime)));
  const close = median(week.map((a) => Number(a.report?.closeTime)));
  const stats = el('div', 'stats');
  const stat = (value, label) => {
    const s = el('div', 'stat');
    s.append(el('span', 'big', value), el('span', 'small', label));
    return s;
  };
  stats.append(
    stat(`${week.length}${weekMore ? '+' : ''}`, 'alerts'),
    stat(dur(ack) || 'none', 'median to ack'),
    stat(dur(close) || 'none', 'median to close'),
  );
  const sources = new Map();
  for (const a of week) {
    const s = String(a.source ?? a.integration?.name ?? 'unknown') || 'unknown';
    sources.set(s, (sources.get(s) ?? 0) + 1);
  }
  const top5 = [...sources].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const legend = el('p', 'small', 'Dark part: P1 and P2. Top sources:');
  const src = el('ul', 'list');
  src.append(
    ...top5.map(([name, n]) => {
      const li = el('li', 'src');
      li.append(el('span', 'name', name), el('span', 'side', String(n)));
      return li;
    }),
  );
  return [chart, stats, legend, src];
}

function render() {
  const unacked = alerts.filter((a) => !a.acknowledged && a.status !== 'closed').length;
  document.getElementById('summary').textContent = `${alerts.length}${more ? '+' : ''} alerts${
    unacked ? ` · ${unacked} not acked` : ''
  }`;
  const counts = new Map();
  for (const a of alerts) counts.set(prio(a), (counts.get(prio(a)) ?? 0) + 1);
  document.getElementById('counts').replaceChildren(
    ...Object.keys(PRIORITY)
      .filter((p) => counts.has(p) || p === filter)
      .map((p) => {
        const chip = el('button', 'chip', `${p} ${counts.get(p) ?? 0}`);
        chip.type = 'button';
        chip.dataset.tone = PRIORITY[p];
        chip.setAttribute('aria-pressed', String(p === filter));
        chip.addEventListener('click', () => {
          filter = filter === p ? '' : p;
          tab = 'alerts';
          syncTabs();
          render();
        });
        return chip;
      }),
  );
  document.getElementById('alerts-tab').textContent = alerts.length
    ? `Alerts · ${alerts.length}${more ? '+' : ''}`
    : 'Alerts';
  panel.replaceChildren(
    ...(tab === 'alerts' ? alertRows() : tab === 'oncall' ? onCallRows() : weekView()),
  );
}

function syncTabs() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (b).dataset.tab === tab));
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'alerts';
    syncTabs();
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    await Promise.all([loadAlerts(), loadSlow(false)]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  filter = '';
  slowKey = '';
  load();
});
