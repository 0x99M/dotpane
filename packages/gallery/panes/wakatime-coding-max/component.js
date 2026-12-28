// Your last 7 days of coding from WakaTime, every 10 minutes: a bar per day with the daily
// average, the best day, and time by language, project or editor added up over the week.
const SVG = 'http://www.w3.org/2000/svg';
const total = document.getElementById('total');
const average = document.getElementById('average');
const best = document.getElementById('best');
const chart = document.getElementById('chart');
const list = document.getElementById('list');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let kind = 'languages';
/** @type {any[]} */
let days = [];

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function statusText(status) {
  if (status === 401 || status === 403) return `WakaTime answered ${status}; check the API key.`;
  if (status === 402) return 'WakaTime answered 402; this range needs a paid plan.';
  if (status === 429) return 'WakaTime asks to slow down; trying again later.';
  return `WakaTime answered ${status}.`;
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your WakaTime API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'WakaTime did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach WakaTime (${code}).`
    : 'WakaTime sent an answer the pane could not read.';
}

function duration(seconds) {
  const min = Math.round((Number(seconds) || 0) / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

const secondsOf = (d) => Number(d?.grand_total?.total_seconds) || 0;
const dateOf = (d) => new Date(`${String(d?.range?.date ?? '').slice(0, 10)}T12:00:00`);

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function draw(avg, bestIndex) {
  const width = 320;
  const height = 120;
  const slot = width / Math.max(1, days.length);
  const most = Math.max(3600, ...days.map(secondsOf));
  const scale = (s) => (s / most) * (height - 36);
  const label = days
    .map(
      (d) => `${dateOf(d).toLocaleDateString([], { weekday: 'short' })} ${duration(secondsOf(d))}`,
    )
    .join(', ');
  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `Coding time per day: ${label}`,
  });
  days.forEach((d, i) => {
    const s = secondsOf(d);
    const h = scale(s);
    const x = i * slot + slot * 0.2;
    if (s > 0)
      root.append(
        svg('rect', {
          x,
          y: height - 20 - h,
          width: slot * 0.6,
          height: h,
          rx: 3,
          class: i === bestIndex ? 'bar best' : 'bar',
        }),
      );
    if (s > 0)
      root.append(
        svg('text', { x: i * slot + slot / 2, y: height - 24 - h, class: 'value' }, duration(s)),
      );
    const date = dateOf(d);
    const name = Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleDateString([], { weekday: 'short' });
    root.append(svg('text', { x: i * slot + slot / 2, y: height - 5, class: 'axis' }, name));
  });
  root.append(
    svg('line', {
      x1: 0,
      x2: width,
      y1: height - 20,
      y2: height - 20,
      class: 'base',
    }),
  );
  if (avg > 0) {
    const y = height - 20 - scale(avg);
    root.append(svg('line', { x1: 0, x2: width, y1: y, y2: y, class: 'avg' }));
  }
  chart.replaceChildren(root);
}

function breakdown() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.kind === kind));
  const sums = new Map();
  for (const d of days)
    for (const item of Array.isArray(d[kind]) ? d[kind] : [])
      sums.set(item.name, (sums.get(item.name) ?? 0) + (Number(item.total_seconds) || 0));
  const rows = [...sums]
    .filter(([, s]) => s >= 60)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);
  const sum = rows.reduce((t, [, s]) => t + s, 0) || 1;
  const most = Math.max(1, ...rows.map(([, s]) => s));
  list.replaceChildren(
    ...rows.map(([name, s]) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.className = 'name';
      n.textContent = String(name ?? 'Other');
      const t = document.createElement('span');
      t.className = 'time';
      t.textContent = `${duration(s)} · ${Math.round((s / sum) * 100)}%`;
      const meter = document.createElement('span');
      meter.className = 'meter';
      const fill = document.createElement('span');
      fill.style.width = `${(s / most) * 100}%`;
      meter.append(fill);
      li.append(n, t, meter);
      return li;
    }),
  );
}

async function load() {
  try {
    const res = await dash.fetch(
      `https://wakatime.com/api/v1/users/current/summaries?range=${encodeURIComponent('Last 7 Days')}&api_key={{secrets.WAKATIME_KEY}}`,
    );
    if (!res.ok) return say(statusText(res.status));
    /** @type {any} */
    const body = await res.json();
    days = Array.isArray(body?.data) ? body.data : [];
    const sum = days.reduce((t, d) => t + secondsOf(d), 0);
    const avg = Number(body?.daily_average?.seconds) || (days.length > 0 ? sum / days.length : 0);
    total.textContent = duration(sum);
    average.textContent = duration(avg);
    let bestIndex = -1;
    days.forEach((d, i) => {
      if (secondsOf(d) > 0 && (bestIndex < 0 || secondsOf(d) > secondsOf(days[bestIndex])))
        bestIndex = i;
    });
    best.textContent =
      bestIndex < 0
        ? '–'
        : `${dateOf(days[bestIndex]).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${duration(secondsOf(days[bestIndex]))}`;
    draw(avg, bestIndex);
    breakdown();
    say(sum === 0 ? 'No coding in the last 7 days.' : '');
  } catch (err) {
    dash.log('WakaTime call failed:', err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    kind = tab.dataset.kind ?? 'languages';
    breakdown();
  });

dash.refresh(600, load);
