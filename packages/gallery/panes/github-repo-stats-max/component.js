// Shows a GitHub repository's counts every 10 minutes and, once an hour, its stars over the last
// 30 days (from stargazer timestamps), its views and clones, and its top contributors.
const note = document.getElementById('note');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const SVG = 'http://www.w3.org/2000/svg';
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Newest stargazer pages read per hour, 100 stars each. */
const STAR_PAGES = 5;
let slowRepo = '';
let slowAt = 0;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${status} — the token has no access or hit its rate limit`;
  if (status === 404) return 'GitHub answered 404 — check the repository name and token access';
  return `GitHub answered ${status}`;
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
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

function gh(path, accept = 'application/vnd.github+json', cache = 0) {
  return dash.fetch(`https://api.github.com${path}`, {
    headers: { accept, authorization: 'Bearer {{secrets.GITHUB_TOKEN}}' },
    ...(cache ? { cache } : {}),
  });
}

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function count(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

/** Reads the newest stargazers (GitHub lists them oldest first) back to 30 days ago. */
async function starTimes(repo, stars) {
  const cutoff = Date.now() - 30 * DAY;
  const last = Math.ceil(stars / 100);
  const times = [];
  for (let page = last; page >= 1 && page > last - STAR_PAGES; page -= 1) {
    const res = await gh(
      `/repos/${repo}/stargazers?per_page=100&page=${page}`,
      'application/vnd.github.star+json',
      3600,
    );
    if (!res.ok) return { status: res.status };
    /** @type {{ starred_at: string }[]} */
    const list = await res.json();
    const parsed = list.map((s) => Date.parse(s.starred_at)).filter(Number.isFinite);
    times.push(...parsed.filter((t) => t >= cutoff));
    if (parsed.length > 0 && parsed[0] < cutoff) return { times, complete: true };
  }
  return { times, complete: last <= STAR_PAGES };
}

function drawStars(stars, history) {
  const chart = document.getElementById('chart');
  const chartNote = document.getElementById('chart-note');
  const gained = document.getElementById('gained');
  chart.replaceChildren();
  if (!history.times) {
    gained.textContent = '';
    chartNote.textContent =
      history.status === 403 || history.status === 404
        ? 'Star history needs admin or collaborator access to the repository'
        : `Star history unavailable (GitHub answered ${history.status})`;
    return;
  }
  // Stars per day, oldest first; today is the last day.
  const perDay = new Array(30).fill(0);
  const today = Math.floor(Date.now() / DAY);
  for (const t of history.times) {
    const i = 29 - (today - Math.floor(t / DAY));
    if (i >= 0 && i < 30) perDay[i] += 1;
  }
  const total = perDay.reduce((a, b) => a + b, 0);
  const totals = [];
  let after = total;
  for (const n of perDay) {
    after -= n;
    totals.push(stars - after);
  }
  const plus = `+${full.format(total)}${history.complete ? '' : '+'}`;
  gained.textContent = `${plus} in 30 days`;
  chartNote.textContent = history.complete
    ? ''
    : `Counted from the newest ${STAR_PAGES * 100} stars only`;
  const low = Math.min(...totals);
  const span = Math.max(...totals) - low || 1;
  const pts = totals.map((v, i) => [(i / 29) * 300, 94 - ((v - low) / span) * 84]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [lx, ly] = pts[pts.length - 1];
  chart.append(
    svg('path', { class: 'area', d: `M0 100 ${line.replace('M', 'L')} L300 100 Z` }),
    svg('path', { class: 'line', d: line }),
    svg('circle', { class: 'dot', cx: lx, cy: ly, r: 3 }),
  );
  chart.setAttribute(
    'aria-label',
    `Stars over the last 30 days: from ${full.format(totals[0])} to ${full.format(stars)}, ${plus}`,
  );
}

function bars(id, days) {
  const el = document.getElementById(id);
  const values = days.map((d) => Number(d.count) || 0);
  const high = Math.max(...values, 1);
  const width = 140 / Math.max(values.length, 1);
  el.replaceChildren(
    ...values.map((v, i) => {
      const h = Math.max((v / high) * 24, v > 0 ? 1.5 : 0.5);
      return svg('rect', {
        x: (i * width + 0.5).toFixed(2),
        y: (24 - h).toFixed(2),
        width: Math.max(width - 1, 0.5).toFixed(2),
        height: h.toFixed(2),
        class: v === high ? 'top' : '',
      });
    }),
  );
}

async function traffic(repo) {
  const trafficNote = document.getElementById('traffic-note');
  const [views, clones] = await Promise.all([
    gh(`/repos/${repo}/traffic/views`, undefined, 3600),
    gh(`/repos/${repo}/traffic/clones`, undefined, 3600),
  ]);
  /** @type {[DashResponse, 'views' | 'clones'][]} */
  const pairs = [
    [views, 'views'],
    [clones, 'clones'],
  ];
  for (const [res, key] of pairs) {
    const label = document.getElementById(key);
    if (!res.ok) {
      label.textContent = '–';
      bars(`${key}-bars`, []);
      trafficNote.textContent =
        res.status === 403 || res.status === 404
          ? 'Traffic needs push access to the repository'
          : `Traffic unavailable (GitHub answered ${res.status})`;
      continue;
    }
    /** @type {{ count: number, uniques: number, views?: { count: number }[], clones?: { count: number }[] }} */
    const data = await res.json();
    label.textContent = `${compact.format(Number(data.count) || 0)} · ${compact.format(Number(data.uniques) || 0)} unique`;
    bars(`${key}-bars`, data[key] ?? []);
    if (res === views) trafficNote.textContent = '';
  }
}

async function contributors(repo) {
  const list = document.getElementById('people');
  const res = await gh(`/repos/${repo}/contributors?per_page=6`, undefined, 3600);
  if (!res.ok) {
    list.replaceChildren();
    return;
  }
  /** @type {{ login: string, avatar_url: string, contributions: number }[]} */
  const people = await res.json();
  const top = Math.max(...people.map((p) => Number(p.contributions) || 0), 1);
  list.replaceChildren(
    ...people.map((p) => {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.alt = '';
      if (/^https:\/\//u.test(String(p.avatar_url))) {
        const src = new URL(p.avatar_url);
        src.searchParams.set('s', '40');
        img.src = src.toString();
      }
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = String(p.login ?? 'unknown');
      who.dataset.dashPrivate = '';
      const num = document.createElement('span');
      num.className = 'num';
      const n = Number(p.contributions) || 0;
      num.textContent = `${full.format(n)} ${n === 1 ? 'commit' : 'commits'}`;
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.style.width = `${Math.max((n / top) * 100, 2).toFixed(1)}%`;
      li.append(img, who, num, document.createElement('span'), bar);
      return li;
    }),
  );
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Repository';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await gh(`/repos/${repo}`);
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ full_name: string, stargazers_count: number, forks_count: number, open_issues_count: number, subscribers_count: number, pushed_at: string | null }} */
    const data = await res.json();
    const stars = Number(data.stargazers_count) || 0;
    document.getElementById('repo').textContent = data.full_name ?? repo;
    count('stars', stars);
    count('forks', data.forks_count);
    count('issues', data.open_issues_count);
    count('watchers', data.subscribers_count);
    const pushed = data.pushed_at ? ago(Date.parse(data.pushed_at)) : '';
    document.getElementById('pushed').textContent = pushed ? `Pushed ${pushed}` : '';
    note.textContent = '';

    // The history, traffic and people change slowly: read them once an hour.
    if (repo !== slowRepo || Date.now() - slowAt > HOUR) {
      slowRepo = repo;
      slowAt = Date.now();
      await Promise.all([
        starTimes(repo, stars).then((history) => drawStars(stars, history)),
        traffic(repo),
        contributors(repo),
      ]);
    }
  } catch (err) {
    slowAt = 0;
    note.textContent = failure(err);
  }
}

dash.refresh(600, load);
dash.onProps(() => {
  slowAt = 0;
  return load();
});
