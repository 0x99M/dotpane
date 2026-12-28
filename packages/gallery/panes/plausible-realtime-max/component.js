// Your site today from Plausible's Stats API v2: visitors right now every 5 minutes, and every
// 30 minutes today against yesterday by hour, today's totals, top pages, sources and goals.
const $ = (id) => document.getElementById(id);
const note = $('note');
const NS = 'http://www.w3.org/2000/svg';
const TABS = ['pages', 'sources', 'goals'];
const number = (n) => new Intl.NumberFormat().format(Math.round(n));
let runs = 0;
let tab = 'pages';
let lists = { pages: [], sources: [], goals: [] };

class Answer extends Error {}

async function query(body, optional = false) {
  const res = await dash.fetch('https://plausible.io/api/v2/query', {
    method: 'POST',
    headers: {
      authorization: 'Bearer {{secrets.PLAUSIBLE_KEY}}',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ site_id: String(dash.props.site), ...body }),
  });
  if (optional && res.status === 400) return [];
  if (!res.ok) {
    let detail;
    try {
      detail = String(/** @type {any} */ (await res.json())?.error ?? '').slice(0, 120);
    } catch {
      detail = '';
    }
    throw new Answer(
      `Plausible answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : detail ? `: ${detail}` : ''}.`,
    );
  }
  const data = /** @type {any} */ (await res.json());
  return Array.isArray(data?.results) ? data.results : [];
}

const stamp = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const metric = (row, i) => Number(row?.metrics?.[i]) || 0;

async function load() {
  $('site').textContent = String(dash.props.site || 'Plausible');
  try {
    const now = Date.now();
    const [live] = await query({
      metrics: ['visitors'],
      date_range: [stamp(now - 5 * 60_000), stamp(now)],
    });
    $('current').textContent = number(metric(live, 0));
    if (runs % 6 === 0) await details();
    runs += 1;
    $('updated').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    note.textContent = 'Right now = unique visitors in the last 5 minutes.';
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Plausible (${String(err?.code ?? 'error')}).`;
  }
}

async function details() {
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const [totals] = await query({
    metrics: ['visitors', 'pageviews', 'bounce_rate'],
    date_range: 'day',
  });
  $('visitors').textContent = number(metric(totals, 0));
  $('pageviews').textContent = number(metric(totals, 1));
  $('bounce').textContent = `${String(Math.round(metric(totals, 2)))}%`;

  const hours = await query({
    metrics: ['visitors'],
    date_range: [isoDay(yesterday), isoDay(today)],
    dimensions: ['time:hour'],
  });
  drawHours(hours, isoDay(today), isoDay(yesterday));

  const top = (dimension) => ({
    metrics: ['visitors'],
    date_range: 'day',
    dimensions: [dimension],
    order_by: [['visitors', 'desc']],
    pagination: { limit: 8, offset: 0 },
  });
  const pages = await query(top('event:page'));
  const sources = await query(top('visit:source'));
  const goals = await query(
    {
      metrics: ['visitors', 'events', 'conversion_rate'],
      date_range: 'day',
      dimensions: ['event:goal'],
      order_by: [['visitors', 'desc']],
    },
    true,
  );
  lists = {
    pages: pages.map((r) => ({
      name: String(r.dimensions?.[0] ?? ''),
      value: metric(r, 0),
      text: `${number(metric(r, 0))} visitors`,
    })),
    sources: sources.map((r) => ({
      name: String(r.dimensions?.[0] || 'Direct / None'),
      value: metric(r, 0),
      text: `${number(metric(r, 0))} visitors`,
    })),
    goals: goals.map((r) => ({
      name: String(r.dimensions?.[0] ?? ''),
      value: metric(r, 2),
      text: `${number(metric(r, 1))} conversions · ${metric(r, 2).toFixed(1)}%`,
    })),
  };
  renderList();
}

function drawHours(rows, today, yesterday) {
  const days = { [today]: new Array(24).fill(0), [yesterday]: new Array(24).fill(0) };
  for (const r of rows) {
    const label = String(r.dimensions?.[0] ?? '');
    const day = days[label.slice(0, 10)];
    const hour = Number(label.slice(11, 13));
    if (day && hour >= 0 && hour < 24) day[hour] = metric(r, 0);
  }
  const nowHour = new Date().getHours();
  const shown = days[today].slice(0, nowHour + 1);
  const top = Math.max(...days[today], ...days[yesterday], 1);
  const point = (v, h) => `${String((h / 23) * 300)},${String(96 - (v / top) * 90)}`;
  const line = (values, cls) => {
    const el = document.createElementNS(NS, 'polyline');
    el.setAttribute('points', values.map(point).join(' '));
    if (cls) el.setAttribute('class', cls);
    return el;
  };
  const dot = document.createElementNS(NS, 'circle');
  const [x, y] = point(shown[shown.length - 1] ?? 0, shown.length - 1).split(',');
  dot.setAttribute('cx', x);
  dot.setAttribute('cy', y);
  dot.setAttribute('r', '3');
  $('chart').replaceChildren(line(days[yesterday], 'alt'), line(shown, ''), dot);
  const sumToday = shown.reduce((a, b) => a + b, 0);
  const sumThen = days[yesterday].slice(0, nowHour + 1).reduce((a, b) => a + b, 0);
  const change = sumThen > 0 ? Math.round(((sumToday - sumThen) / sumThen) * 100) : 0;
  $('versus').textContent =
    sumThen > 0 ? `${change >= 0 ? '+' : '−'}${String(Math.abs(change))}% on yesterday so far` : '';
  $('chart').setAttribute(
    'aria-label',
    `Visitors per hour. Today: ${shown.map((v, h) => `${String(h)}h ${String(v)}`).join(', ')}. Yesterday: ${days[yesterday].map((v, h) => `${String(h)}h ${String(v)}`).join(', ')}`,
  );
}

function renderList() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  const rows = lists[tab];
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      tab === 'goals'
        ? 'No goal conversions today (or no goals set up).'
        : 'No visitors yet today.';
    $('list').replaceChildren(li);
    return;
  }
  const most = Math.max(...rows.map((r) => r.value), 1);
  $('list').replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'main';
      name.textContent = r.name;
      const value = document.createElement('span');
      value.className = 'amount';
      value.textContent = r.text;
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${String(Math.max((r.value / most) * 100, 2))}%`;
      li.append(name, value, fill);
      return li;
    }),
  );
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    renderList();
  });

dash.refresh(300, load);
dash.onProps(() => {
  runs = 0;
  void load();
});
