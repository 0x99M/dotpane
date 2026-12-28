// A GitHub repository's views and clones over the last 14 days from the traffic API, once an hour
// (two calls, cached): totals with uniques, and a daily bar chart with uniques as a line.
const note = document.getElementById('note');
const chart = document.getElementById('chart');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const SVG = 'http://www.w3.org/2000/svg';
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
const fmt = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403)
    return 'GitHub answered 403 — traffic needs push or admin access (Administration read)';
  if (status === 404) return 'GitHub answered 404 — check the repository and token access';
  return `GitHub answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitHub token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer';
    default:
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** GitHub leaves out days with no traffic: fill the last 14 UTC days in. */
function days(list) {
  const byDay = new Map(
    (Array.isArray(list) ? list : []).map((d) => [
      String(d?.timestamp ?? '').slice(0, 10),
      { count: Number(d?.count) || 0, uniques: Number(d?.uniques) || 0 },
    ]),
  );
  const today = Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
  return Array.from({ length: 14 }, (_, i) => {
    const t = today - (13 - i) * 86_400_000;
    const v = byDay.get(new Date(t).toISOString().slice(0, 10)) ?? { count: 0, uniques: 0 };
    return { t, ...v };
  });
}

function draw(series, what) {
  const top = Math.max(1, ...series.map((d) => d.count));
  const w = 280 / series.length;
  const busiest = series.reduce((a, b, i) => (b.count > series[a].count ? i : a), 0);
  const bars = series.map((d, i) => {
    const h = (d.count / top) * 92;
    const rect = svg('rect', {
      x: (i * w + w * 0.15).toFixed(2),
      y: (100 - h).toFixed(2),
      width: (w * 0.7).toFixed(2),
      height: Math.max(h, 0.5).toFixed(2),
      class: i === busiest && d.count > 0 ? 'hot' : 'col',
    });
    const title = svg('title', {});
    title.textContent = `${day.format(d.t)}: ${fmt.format(d.count)} ${what}, ${fmt.format(d.uniques)} unique`;
    rect.append(title);
    return rect;
  });
  const points = series
    .map((d, i) => `${(i * w + w / 2).toFixed(1)},${(100 - (d.uniques / top) * 92).toFixed(1)}`)
    .join(' ');
  chart.replaceChildren(...bars, svg('polyline', { points, class: 'uniq' }));
  chart.setAttribute(
    'aria-label',
    `${what} per day from ${day.format(series[0].t)} to ${day.format(series[13].t)}; busiest ${day.format(series[busiest].t)} with ${fmt.format(series[busiest].count)}`,
  );
}

function show(id, value, uniques, unit) {
  const n = Number(value);
  document.getElementById(id).textContent = Number.isFinite(n) ? fmt.format(n) : '–';
  const u = Number(uniques);
  document.getElementById(`${id}-u`).textContent = Number.isFinite(u)
    ? `${fmt.format(u)} unique ${unit}`
    : '';
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS, cache: 3600 });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  const clonesChart = dash.props.chart === 'Clones';
  try {
    const base = `https://api.github.com/repos/${repo}/traffic`;
    const [views, clones] = await Promise.all([get(`${base}/views`), get(`${base}/clones`)]);
    show('views', views?.count, views?.uniques, 'visitors');
    show('clones', clones?.count, clones?.uniques, 'cloners');
    const series = clonesChart ? days(clones?.clones) : days(views?.views);
    draw(series, clonesChart ? 'clones' : 'views');
    note.textContent = `${clonesChart ? 'Clones' : 'Views'} per day, unique as a line · times in UTC`;
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
