// Compares the views of up to five Wikipedia articles from the Wikimedia pageviews REST API
// (keyless), every 6 hours, one call per article: daily for 30/90 days, monthly for 1/2 years,
// linear or log scale, with a stats table; plus the most read articles of the latest day.
const API = 'https://wikimedia.org/api/rest_v1/metrics/pageviews';
const SVG = 'http://www.w3.org/2000/svg';
const COLORS = ['#1a1c1f', '#3f5800', '#3b6fb6', '#c76a12', '#8a4bc4'];
const RANGES = { '30 days': 30, '90 days': 90, '1 year': 365, '2 years': 730 };
const SKIP = /^(Main_Page|Special:|Wikipedia:|File:|Portal:|Help:|Template:|Category:|-$)/u;

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
const input = /** @type {HTMLInputElement} */ ($('new'));
let articles = [];
let range = 90;
let log = false;
let tab = 'compare';
/** @type {Map<string, { day: number, views: number }[] | string>} */
const data = new Map();
let topLoaded = '';

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Wikimedia took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

const stamp = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
const short = (n) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e4
      ? `${Math.round(n / 1e3)}k`
      : Math.round(n).toLocaleString();
const pretty = (t) => t.replaceAll('_', ' ');

function lang() {
  const l = String(dash.props.language ?? '')
    .trim()
    .toLowerCase();
  return /^[a-z][a-z-]{1,15}$/u.test(l) ? l : 'en';
}

function dayOf(ts) {
  const s = String(ts);
  return /^\d{8}/u.test(s)
    ? Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)))
    : Date.parse(s);
}

const monthly = () => range > 90;
const when = (ms) =>
  new Date(ms).toLocaleDateString([], {
    ...(monthly() ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }),
    timeZone: 'UTC',
  });

function el(name, attrs = {}, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

async function fetchArticle(title) {
  const now = new Date();
  let span;
  if (monthly()) {
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0);
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (range === 365 ? 12 : 24), 1);
    span = `monthly/${stamp(start)}/${stamp(end)}`;
  } else {
    const end = Date.now() - 864e5;
    span = `daily/${stamp(end - (range - 1) * 864e5)}/${stamp(end)}`;
  }
  const path = encodeURIComponent(title.replaceAll(' ', '_'));
  const res = await dash.fetch(
    `${API}/per-article/${lang()}.wikipedia/all-access/user/${path}/${span}`,
    {
      cache: 3600,
    },
  );
  if (res.status === 404) return 'No views found; check the title';
  if (!res.ok) return `Wikimedia answered ${res.status}`;
  /** @type {any} */
  const body = await res.json();
  return (Array.isArray(body?.items) ? body.items : [])
    .map((it) => ({ day: dayOf(it.timestamp), views: Number(it.views) || 0 }))
    .filter((d) => Number.isFinite(d.day))
    .sort((a, b) => a.day - b.day);
}

function drawChart() {
  const W = Math.round(chart.clientWidth) || 420;
  const H = Math.round(chart.clientHeight) || 150;
  const pad = { l: 40, r: 6, t: 6, b: 14 };
  const series = articles.map((a) => data.get(a)).filter((s) => Array.isArray(s) && s.length);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (series.length === 0) {
    chart.replaceChildren(
      el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, 'No data yet'),
    );
    return;
  }
  const days = [
    ...new Set(series.flatMap((s) => (Array.isArray(s) ? s.map((d) => d.day) : []))),
  ].sort((a, b) => a - b);
  const first = days[0];
  const last = days.at(-1) ?? first;
  const vals = series.flatMap((s) => (Array.isArray(s) ? s.map((d) => d.views) : []));
  const hi = Math.max(1, ...vals);
  const lo = log ? Math.max(1, Math.min(...vals.filter((v) => v > 0))) : 0;
  const f = (v) => (log ? Math.log10(Math.max(v, lo)) : v);
  const x = (d) => pad.l + ((W - pad.l - pad.r) * (d - first)) / Math.max(1, last - first);
  const y = (v) =>
    pad.t + (H - pad.t - pad.b) * (1 - (f(v) - f(lo)) / Math.max(1e-9, f(hi) - f(lo)));
  const parts = [
    el('line', { x1: pad.l, x2: W - pad.r, y1: y(lo), y2: y(lo), stroke: '#d5d9df' }),
    el('text', { x: pad.l - 4, y: y(hi) + 8, 'text-anchor': 'end' }, short(hi)),
    el('text', { x: pad.l - 4, y: y(lo), 'text-anchor': 'end' }, short(lo)),
    el('text', { x: pad.l, y: H - 2 }, when(first)),
    el('text', { x: W - pad.r, y: H - 2, 'text-anchor': 'end' }, when(last)),
  ];
  articles.forEach((a, i) => {
    const s = data.get(a);
    if (!Array.isArray(s) || s.length === 0) return;
    const d = s
      .map((p, k) => `${k ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.views).toFixed(1)}`)
      .join('');
    const path = el('path', {
      d,
      fill: 'none',
      stroke: COLORS[i],
      'stroke-width': i === 0 ? 2 : 1.5,
    });
    path.append(el('title', {}, pretty(a)));
    parts.push(path);
  });
  chart.setAttribute(
    'aria-label',
    `${monthly() ? 'Monthly' : 'Daily'} views of ${articles.map(pretty).join(', ')} from ${when(first)} to ${when(last)}${log ? ', log scale' : ''}`,
  );
  chart.replaceChildren(...parts);
}

function drawTable() {
  const totals = articles.map((a) => {
    const s = data.get(a);
    return Array.isArray(s) ? s.reduce((t, d) => t + d.views, 0) : 0;
  });
  const all = totals.reduce((t, v) => t + v, 0);
  $('rows').replaceChildren(
    ...articles.map((a, i) => {
      const s = data.get(a);
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = COLORS[i];
      name.append(sw, pretty(a));
      name.title = pretty(a);
      const cells = [name];
      if (Array.isArray(s) && s.length) {
        const peak = s.reduce((p, d) => (d.views > p.views ? d : p));
        const daysCovered = monthly() ? (s.at(-1).day - s[0].day) / 864e5 + 30 : s.length;
        for (const text of [
          short(totals[i]),
          short(totals[i] / Math.max(1, daysCovered)),
          `${when(peak.day)} · ${short(peak.views)}`,
          all ? `${Math.round((totals[i] / all) * 100)}%` : '–',
        ]) {
          const td = document.createElement('td');
          td.textContent = text;
          cells.push(td);
        }
      } else {
        const td = document.createElement('td');
        td.colSpan = 4;
        td.textContent = typeof s === 'string' ? s : 'Loading…';
        cells.push(td);
      }
      const rm = document.createElement('td');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '×';
      b.setAttribute('aria-label', `Remove ${pretty(a)}`);
      b.addEventListener('click', () => {
        articles = articles.filter((x) => x !== a);
        void save();
        render();
      });
      rm.append(b);
      cells.push(rm);
      tr.append(...cells);
      return tr;
    }),
  );
}

function render() {
  document
    .querySelectorAll('[data-tab]')
    .forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab)));
  document
    .querySelectorAll('[data-range]')
    .forEach((b) =>
      b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-range')) === range)),
    );
  $('scale').setAttribute('aria-pressed', String(log));
  $('compare').hidden = tab !== 'compare';
  $('top').hidden = tab !== 'top';
  $('ranges').hidden = tab !== 'compare';
  $('scale').hidden = tab !== 'compare';
  input.disabled = articles.length >= 5;
  input.placeholder = articles.length >= 5 ? 'Remove one to add another' : 'Add an article title';
  drawChart();
  drawTable();
}

async function save() {
  try {
    await dash.storage.set('articles', { from: propList(), list: articles });
  } catch (err) {
    dash.log('could not save the list:', err.code ?? err);
  }
}

function propList() {
  const raw = Array.isArray(dash.props.articles) ? dash.props.articles : [];
  const list = [
    ...new Set(raw.map((a) => String(a).trim().replaceAll('_', ' ').slice(0, 250)).filter(Boolean)),
  ].slice(0, 5);
  return list.length ? list : ['Albert Einstein'];
}

async function load() {
  $('status').textContent = 'Loading…';
  data.clear();
  render();
  for (const a of articles) {
    try {
      data.set(a, await fetchArticle(a));
    } catch (err) {
      data.set(a, failure(err));
    }
    render();
  }
  $('status').textContent = `Views by people, not bots · ${lang()}.wikipedia · Wikimedia`;
  if (tab === 'top') void loadTop();
}

async function loadTop() {
  const day = new Date(Date.now() - 864e5);
  const key = `${lang()}-${stamp(day)}`;
  if (topLoaded === key) return;
  $('top-head').textContent = 'Loading…';
  try {
    const [y, m, d] = [
      day.getUTCFullYear(),
      String(day.getUTCMonth() + 1).padStart(2, '0'),
      String(day.getUTCDate()).padStart(2, '0'),
    ];
    let res = await dash.fetch(`${API}/top/${lang()}.wikipedia/all-access/${y}/${m}/${d}`, {
      cache: 3600,
    });
    if (res.status === 404) {
      const prev = new Date(day.getTime() - 864e5);
      res = await dash.fetch(
        `${API}/top/${lang()}.wikipedia/all-access/${prev.getUTCFullYear()}/${String(prev.getUTCMonth() + 1).padStart(2, '0')}/${String(prev.getUTCDate()).padStart(2, '0')}`,
        { cache: 3600 },
      );
    }
    if (!res.ok) {
      $('top-head').textContent = `Wikimedia answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const item = body?.items?.[0];
    const list = (Array.isArray(item?.articles) ? item.articles : [])
      .filter((a) => typeof a?.article === 'string' && !SKIP.test(a.article))
      .slice(0, 25);
    topLoaded = key;
    $('top-head').textContent =
      `Most read on ${lang()}.wikipedia, ${new Date(Date.UTC(Number(item?.year), Number(item?.month) - 1, Number(item?.day))).toLocaleDateString([], { day: 'numeric', month: 'long', timeZone: 'UTC' })}`;
    $('top-list').replaceChildren(
      ...list.map((a, i) => {
        const li = document.createElement('li');
        const rank = document.createElement('span');
        rank.className = 'rank';
        rank.textContent = String(i + 1);
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = pretty(a.article);
        const views = document.createElement('span');
        views.className = 'views';
        views.textContent = short(Number(a.views) || 0);
        const add = document.createElement('button');
        add.type = 'button';
        const title = pretty(a.article);
        add.textContent = articles.includes(title) ? 'Added' : 'Compare';
        add.disabled = articles.includes(title) || articles.length >= 5;
        add.addEventListener('click', () => {
          articles = [...articles, title].slice(0, 5);
          void save();
          tab = 'compare';
          void addOne(title);
        });
        li.append(rank, name, views, add);
        return li;
      }),
    );
  } catch (err) {
    $('top-head').textContent = failure(err);
  }
}

async function addOne(title) {
  render();
  try {
    data.set(title, await fetchArticle(title));
  } catch (err) {
    data.set(title, failure(err));
  }
  render();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = input.value.trim().replaceAll('_', ' ').slice(0, 250);
  if (!title || articles.includes(title) || articles.length >= 5) return;
  input.value = '';
  articles = [...articles, title];
  void save();
  void addOne(title);
});
document.querySelectorAll('[data-range]').forEach((b) =>
  b.addEventListener('click', () => {
    range = Number(b.getAttribute('data-range'));
    void load();
  }),
);
document.querySelectorAll('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    render();
    if (tab === 'top') void loadTop();
  }),
);
$('scale').addEventListener('click', () => {
  log = !log;
  render();
});

async function start() {
  range = RANGES[String(dash.props.range)] ?? 90;
  articles = propList();
  try {
    /** @type {any} */
    const kept = await dash.storage.get('articles');
    if (kept && JSON.stringify(kept.from) === JSON.stringify(articles) && Array.isArray(kept.list))
      articles = kept.list.map(String).filter(Boolean).slice(0, 5);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  dash.refresh(21600, load);
}

dash.onProps((props) => {
  range = RANGES[String(props.range)] ?? range;
  articles = propList();
  topLoaded = '';
  void save();
  void load();
});
dash.onResize(() => render());
void start();
