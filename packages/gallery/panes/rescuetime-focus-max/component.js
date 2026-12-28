// RescueTime every 15 minutes: today's pulse, categories and top activities, and a two-week chart of
// logged hours split into productive, neutral and distracting time (the daily feed is read hourly).
const API = 'https://www.rescuetime.com/anapi';
const AUTH = { authorization: 'Bearer {{secrets.RESCUETIME_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const LEVELS = [
  { level: 2, name: 'Very productive', color: '#3f5800', weight: 100 },
  { level: 1, name: 'Productive', color: '#c9f24d', weight: 75 },
  { level: 0, name: 'Neutral', color: '#c3c8cf', weight: 50 },
  { level: -1, name: 'Distracting', color: '#f4a18f', weight: 25 },
  { level: -2, name: 'Very distracting', color: '#b42318', weight: 0 },
];
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'today';
let levels = new Map();
let categories = [];
let activities = [];
let days = [];
let daysAt = 0;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `RescueTime answered ${err.status}; check the API key.`;
  if (err?.status) return `RescueTime answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your RescueTime API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'RescueTime did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach RescueTime (${code}).`
    : 'RescueTime sent an answer the pane could not read.';
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok) throw Object.assign(new Error('rescuetime'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function hours(seconds) {
  const min = Math.round(seconds / 60);
  if (!Number.isFinite(min) || min <= 0) return '0m';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${pad(min % 60)}m`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Rows as objects keyed by lower-case header ("time spent (seconds)", "category", …). */
function table(data) {
  const headers = (data.row_headers ?? []).map((h) => String(h).toLowerCase());
  return (data.rows ?? []).map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
}

const secondsOf = (r) => Number(r['time spent (seconds)']) || 0;

function pulseOf() {
  const sum = [...levels.values()].reduce((a, b) => a + b, 0);
  if (sum <= 0) return null;
  return Math.round(LEVELS.reduce((a, l) => a + (levels.get(l.level) ?? 0) * l.weight, 0) / sum);
}

function gauge(pulse) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const ring = svg('svg', {
    class: 'gauge',
    viewBox: '0 0 100 100',
    role: 'img',
    'aria-label': pulse === null ? 'No time logged today' : `Productivity pulse ${pulse} of 100`,
  });
  ring.append(svg('circle', { cx: 50, cy: 50, r, class: 'ring' }));
  if (pulse !== null)
    ring.append(
      svg('circle', {
        cx: 50,
        cy: 50,
        r,
        class: 'fill',
        'stroke-dasharray': `${(c * pulse) / 100} ${c}`,
        transform: 'rotate(-90 50 50)',
      }),
    );
  ring.append(svg('text', { x: 50, y: 56, 'text-anchor': 'middle', class: 'score' }, pulse ?? '–'));
  return ring;
}

function bars(rows, nameKey, colorOf) {
  const top = rows.slice(0, 6);
  const most = Math.max(1, ...top.map(secondsOf));
  const width = 320;
  const rowH = 22;
  const label = 130;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${Math.max(1, top.length) * rowH}`,
    role: 'img',
    'aria-label': top.map((r) => `${r[nameKey]} ${hours(secondsOf(r))}`).join(', '),
  });
  top.forEach((r, i) => {
    const y = i * rowH;
    chart.append(svg('text', { x: 0, y: y + 14, class: 'note' }, String(r[nameKey]).slice(0, 22)));
    const bar = svg('rect', {
      x: label,
      y: y + 4,
      width: Math.max(2, ((width - label - 50) * secondsOf(r)) / most),
      height: 12,
      rx: 2,
    });
    bar.setAttribute('fill', colorOf(r));
    chart.append(bar);
    chart.append(
      svg(
        'text',
        { x: width, y: y + 14, class: 'label', 'text-anchor': 'end' },
        hours(secondsOf(r)),
      ),
    );
  });
  return chart;
}

function todayView() {
  const sum = [...levels.values()].reduce((a, b) => a + b, 0);
  if (sum <= 0) return [el('p', 'empty', 'Nothing logged yet today.')];
  const top = el('div', 'top');
  const split = el('div', 'split');
  for (const l of LEVELS) {
    const s = levels.get(l.level) ?? 0;
    if (s <= 0) continue;
    const part = el('span');
    part.style.flexGrow = String(s);
    part.style.background = l.color;
    part.title = `${l.name}: ${hours(s)}`;
    split.append(part);
  }
  const side = el('div', 'grow');
  side.append(el('strong', '', `${hours(sum)} logged today`), split);
  top.append(gauge(pulseOf()), side);
  const level = (r) => LEVELS.find((l) => l.level === Number(r.productivity))?.color ?? '#1a1c1f';
  const ol = el('ol');
  for (const a of activities.slice(0, 8)) {
    const li = el('li');
    const name = el('span', 'name', String(a.activity ?? ''));
    name.style.setProperty('--key', level(a));
    li.append(name, el('span', 'side', hours(secondsOf(a))));
    li.append(el('span', 'meta', String(a.category ?? '')));
    ol.append(li);
  }
  return [
    top,
    el('h3', '', 'Categories'),
    bars(categories, 'category', () => '#1a1c1f'),
    el('h3', '', 'Top activities'),
    ol,
  ];
}

function weekView() {
  const list = days.slice(-13).map((d) => ({
    date: String(d.date ?? ''),
    pulse: Number(d.productivity_pulse),
    good: (Number(d.all_productive_hours) || 0) * 3600,
    mid: (Number(d.neutral_hours) || 0) * 3600,
    bad: (Number(d.all_distracting_hours) || 0) * 3600,
  }));
  list.push({
    date: today(),
    pulse: pulseOf() ?? NaN,
    good: (levels.get(2) ?? 0) + (levels.get(1) ?? 0),
    mid: levels.get(0) ?? 0,
    bad: (levels.get(-1) ?? 0) + (levels.get(-2) ?? 0),
  });
  const total = (d) => d.good + d.mid + d.bad;
  const most = Math.max(3600, ...list.map(total));
  const width = 320;
  const height = 140;
  const slot = width / list.length;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${height + 30}`,
    role: 'img',
    'aria-label': `Logged time per day: ${list.map((d) => `${d.date} ${hours(total(d))}${Number.isFinite(d.pulse) ? `, pulse ${d.pulse}` : ''}`).join('; ')}`,
  });
  list.forEach((d, i) => {
    const x = i * slot + 3;
    let y = height;
    for (const [key, color] of [
      ['good', '#c9f24d'],
      ['mid', '#c3c8cf'],
      ['bad', '#b42318'],
    ]) {
      const h = (d[key] / most) * (height - 16);
      if (h <= 0) continue;
      y -= h;
      const r = svg('rect', { x, y, width: slot - 6, height: h });
      r.setAttribute('fill', color);
      chart.append(r);
    }
    if (Number.isFinite(d.pulse))
      chart.append(
        svg(
          'text',
          { x: x + (slot - 6) / 2, y: y - 3, class: 'note', 'text-anchor': 'middle' },
          String(d.pulse),
        ),
      );
    const date = new Date(`${d.date}T12:00:00`);
    chart.append(
      svg(
        'text',
        { x: x + (slot - 6) / 2, y: height + 14, class: 'note', 'text-anchor': 'middle' },
        Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString([], { weekday: 'narrow' }),
      ),
    );
  });
  const last7 = list.slice(-7);
  const withPulse = last7.filter((d) => Number.isFinite(d.pulse) && total(d) > 0);
  const avg = withPulse.length
    ? Math.round(withPulse.reduce((a, d) => a + d.pulse, 0) / withPulse.length)
    : null;
  const best = [...withPulse].sort((a, b) => b.pulse - a.pulse)[0];
  const stats = el('div', 'stats');
  const stat = (value, label) => {
    const box = el('div', 'stat');
    box.append(el('strong', '', value), el('span', '', label));
    return box;
  };
  stats.append(
    stat(avg === null ? '–' : String(avg), 'average pulse, 7 days'),
    stat(hours(last7.reduce((a, d) => a + total(d), 0)), 'logged, 7 days'),
    stat(
      best ? new Date(`${best.date}T12:00:00`).toLocaleDateString([], { weekday: 'short' }) : '–',
      'best day',
    ),
  );
  const legend = el('div', 'legend');
  for (const [name, color] of [
    ['Productive', '#c9f24d'],
    ['Neutral', '#c3c8cf'],
    ['Distracting', '#b42318'],
  ]) {
    const key = el('span', '', name);
    key.style.setProperty('--key', color);
    legend.append(key);
  }
  return [stats, chart, legend];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const pulse = pulseOf();
  summary.textContent = pulse === null ? 'No time yet today' : `Pulse ${pulse} today`;
  body.replaceChildren(...(view === 'week' ? weekView() : todayView()));
}

async function load() {
  const day = today();
  const query = (kind) =>
    new URLSearchParams({
      format: 'json',
      perspective: 'rank',
      restrict_kind: kind,
      restrict_begin: day,
      restrict_end: day,
    });
  try {
    const prod = table(await get(`/data?${query('productivity')}`));
    levels = new Map(LEVELS.map((l) => [l.level, 0]));
    for (const r of prod) {
      const l = Number(r.productivity);
      if (levels.has(l)) levels.set(l, levels.get(l) + secondsOf(r));
    }
    categories = table(await get(`/data?${query('overview')}`));
    activities = table(await get(`/data?${query('activity')}`));
    if (Date.now() - daysAt > 3_600_000) {
      const feed = await get('/daily_summary_feed', 3600);
      days = (Array.isArray(feed) ? feed : []).sort((a, b) =>
        String(a.date).localeCompare(String(b.date)),
      );
      daysAt = Date.now();
    }
    say('');
    render();
  } catch (err) {
    dash.log('RescueTime call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'today';
    render();
  });

dash.refresh(900, load);
dash.onProps(load);
