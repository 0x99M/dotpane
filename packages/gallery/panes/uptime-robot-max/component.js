// Asks UptimeRobot (API v2 getMonitors) every 5 minutes for all monitors with logs, response
// times averaged per 30 minutes and 1/7/30-day uptime ratios, and shows one monitor in detail.
const STATUS = {
  0: ['Paused', 'off', 3],
  1: ['Not checked yet', 'off', 3],
  2: ['Up', 'ok', 2],
  8: ['Seems down', 'warn', 1],
  9: ['Down', 'bad', 0],
};
const LOG = {
  1: ['Down', 'bad'],
  2: ['Up', 'ok'],
  98: ['Started', 'info'],
  99: ['Paused', 'off'],
};
const BODY = [
  'api_key={{secrets.UPTIMEROBOT_KEY}}',
  'format=json',
  'logs=1',
  'logs_limit=10',
  'response_times=1',
  'response_times_average=30',
  'custom_uptime_ratios=1-7-30',
].join('&');

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
let monitors = [];
let picked = null;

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

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function lasted(seconds) {
  const s = Number(seconds) || 0;
  if (s < 90) return `${Math.max(Math.round(s), 0)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

/** "99.954-99.9-100" → [99.954, 99.9, 100]; anything missing is null. */
function ratios(m) {
  const parts = String(m.custom_uptime_ratio ?? '').split('-');
  return [0, 1, 2].map((i) => {
    const n = Number.parseFloat(parts[i] ?? '');
    return Number.isFinite(n) ? n : null;
  });
}

const pct = (n) => (n === null ? '–' : `${n >= 99.995 ? '100' : n.toFixed(2)}%`);
const statusOf = (m) => STATUS[m.status] ?? ['Unknown', 'off', 3];

function renderDetail() {
  const m = monitors.find((x) => x.id === picked);
  if (!m) return;
  const [label, tone] = statusOf(m);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(m.friendly_name ?? 'Monitor');
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const [r1, r7, r30] = ratios(m);
  document.getElementById('r1').textContent = pct(r1);
  document.getElementById('r7').textContent = pct(r7);
  document.getElementById('r30').textContent = pct(r30);

  const times = (Array.isArray(m.response_times) ? m.response_times : [])
    .filter((t) => Number.isFinite(Number(t?.value)))
    .sort((a, b) => a.datetime - b.datetime);
  const values = times.map((t) => Number(t.value));
  const avg = Number.parseFloat(m.average_response_time);
  document.getElementById('rt-label').textContent =
    values.length > 0
      ? `Response time, last 24 hours · average ${Math.round(Number.isFinite(avg) ? avg : 0)} ms · peak ${Math.max(...values)} ms`
      : 'No response times for this monitor';
  lineChart(
    document.getElementById('chart'),
    values,
    values.length > 0
      ? `Response time over the last 24 hours, from ${Math.min(...values)} to ${Math.max(...values)} ms`
      : 'No response times',
  );

  const logs = (Array.isArray(m.logs) ? m.logs : []).slice(0, 10);
  const events = document.getElementById('events');
  if (logs.length === 0) return events.replaceChildren(el('li', '', 'No events yet.'));
  events.replaceChildren(
    ...logs.map((l) => {
      const [kind, tone] = LOG[l.type] ?? ['Event', 'off'];
      const li = el('li');
      const reason = [l.reason?.code, l.reason?.detail]
        .filter((x) => x && x !== '0' && x !== kind)
        .join(' ');
      const text = l.type === 1 ? `${kind} for ${lasted(l.duration)}` : kind;
      li.append(dot(tone), el('span', 'name', reason ? `${text} · ${reason}` : text));
      li.append(el('span', 'side', ago(l.datetime)));
      return li;
    }),
  );
}

function render() {
  monitors.sort(
    (a, b) =>
      statusOf(a)[2] - statusOf(b)[2] ||
      String(a.friendly_name).localeCompare(String(b.friendly_name)),
  );
  if (!monitors.some((m) => m.id === picked)) picked = monitors[0]?.id ?? null;
  const up = monitors.filter((m) => m.status === 2).length;
  const down = monitors.filter((m) => m.status === 8 || m.status === 9).length;
  document.getElementById('counts').textContent = `${up} up · ${down} down`;
  if (monitors.length === 0) {
    document.getElementById('name').textContent = 'No monitors yet';
    picker.replaceChildren();
    return;
  }
  picker.replaceChildren(
    ...monitors.map((m) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(m.id === picked));
      button.append(
        dot(statusOf(m)[1]),
        priv(el('span', 'name', String(m.friendly_name ?? 'Monitor'))),
      );
      button.append(el('span', 'side', pct(ratios(m)[2])));
      button.addEventListener('click', () => {
        picked = m.id;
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
    const res = await dash.fetch('https://api.uptimerobot.com/v2/getMonitors', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'cache-control': 'no-cache',
      },
      body: BODY,
    });
    if (!res.ok) return show(`UptimeRobot answered ${res.status}. Check the API key.`);
    const data = /** @type {any} */ (await res.json());
    if (data.stat !== 'ok')
      return show(`UptimeRobot: ${String(data.error?.message ?? 'the call failed')}`);
    monitors = (Array.isArray(data.monitors) ? data.monitors : []).filter(Boolean);
    render();
  } catch (err) {
    dash.log('UptimeRobot call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your UptimeRobot API key in settings.');
    show(`Could not reach UptimeRobot (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
