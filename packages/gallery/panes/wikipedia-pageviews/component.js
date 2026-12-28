// Daily views of one Wikipedia article over the last 30 days from the Wikimedia pageviews REST API
// (keyless, people only, not bots), every 6 hours: the latest day, the daily average, the week
// on week change and a bar per day with the busiest one picked out.
const SVG = 'http://www.w3.org/2000/svg';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
let days = [];

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Wikimedia took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

const stamp = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
const short = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n.toLocaleString();

/** "2026110100" (or an ISO time) to a UTC day in ms. */
function dayOf(ts) {
  const s = String(ts);
  const ms = /^\d{8}/u.test(s)
    ? Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)))
    : Date.parse(s);
  return Number.isFinite(ms) ? ms : NaN;
}

const label = (ms) =>
  new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' });

function settings() {
  const lang = String(dash.props.language ?? '')
    .trim()
    .toLowerCase();
  const article =
    String(dash.props.article ?? '')
      .trim()
      .slice(0, 250) || 'Albert Einstein';
  return { lang: /^[a-z][a-z-]{1,15}$/u.test(lang) ? lang : 'en', article };
}

function draw() {
  if (days.length === 0) return;
  const W = Math.round(chart.clientWidth) || 300;
  const H = Math.round(chart.clientHeight) || 80;
  const top = Math.max(1, ...days.map((d) => d.views));
  const peak = days.findIndex((d) => d.views === top);
  const bw = W / days.length;
  /** @type {Element[]} */
  const parts = days.map((d, i) => {
    const h = ((H - 16) * d.views) / top;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * bw + 0.5));
    r.setAttribute('y', String(H - 12 - h));
    r.setAttribute('width', String(Math.max(1, bw - 1)));
    r.setAttribute('height', String(Math.max(0.5, h)));
    r.setAttribute('fill', i === peak ? '#c9f24d' : '#e3f7a8');
    r.setAttribute('stroke', '#1a1c1f');
    r.setAttribute('stroke-width', i === peak ? '1' : '0.4');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${label(d.day)}: ${d.views.toLocaleString()} views`;
    r.append(t);
    return r;
  });
  const text = (s, x, anchor, y = H - 2) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', anchor);
    t.textContent = s;
    return t;
  };
  const px = Math.min(W - 4, Math.max(4, peak * bw + bw / 2));
  parts.push(
    text(label(days[0].day), 0, 'start'),
    text(label(days.at(-1).day), W, 'end'),
    text(`peak ${short(top)}, ${label(days[peak].day)}`, px, px > W / 2 ? 'end' : 'start', 9),
  );
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  chart.setAttribute(
    'aria-label',
    `Daily views from ${label(days[0].day)} to ${label(days.at(-1).day)}; busiest ${label(days[peak].day)} with ${top.toLocaleString()}`,
  );
  chart.replaceChildren(...parts);
}

async function load() {
  const { lang, article } = settings();
  const end = Date.now() - 864e5;
  const title = encodeURIComponent(article.replaceAll(' ', '_'));
  $('title').textContent = article;
  $('project').textContent = `${lang}.wikipedia`;
  try {
    const res = await dash.fetch(
      `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${lang}.wikipedia/all-access/user/${title}/daily/${stamp(end - 29 * 864e5)}/${stamp(end)}`,
      { cache: 3600 },
    );
    if (res.status === 404) {
      $('status').textContent =
        'No views found. Check the title (as in the article’s address) and language.';
      return;
    }
    if (!res.ok) {
      $('status').textContent = `Wikimedia answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    days = (Array.isArray(data?.items) ? data.items : [])
      .map((it) => ({ day: dayOf(it.timestamp), views: Number(it.views) || 0 }))
      .filter((d) => Number.isFinite(d.day))
      .sort((a, b) => a.day - b.day);
    if (days.length === 0) {
      $('status').textContent = 'No views in the last 30 days.';
      return;
    }
    const last = days.at(-1);
    const sum = (list) => list.reduce((s, d) => s + d.views, 0);
    const recent = sum(days.slice(-7));
    const before = sum(days.slice(-14, -7));
    $('last').textContent = last.views.toLocaleString();
    $('last-label').textContent = stamp(last.day) === stamp(end) ? 'yesterday' : label(last.day);
    $('avg').textContent = Math.round(sum(days) / days.length).toLocaleString();
    $('week').textContent = before
      ? `${recent >= before ? '+' : '−'}${Math.abs(Math.round(((recent - before) / before) * 100))}%`
      : '–';
    draw();
    $('status').textContent =
      `${sum(days).toLocaleString()} views in ${days.length} days · Wikimedia`;
  } catch (err) {
    $('status').textContent = failure(err);
  }
}

dash.onResize(() => draw());
dash.refresh(21600, load);
dash.onProps(() => void load());
