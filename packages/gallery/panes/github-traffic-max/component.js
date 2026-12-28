// Views and clones of up to five GitHub repositories every hour, saved day by day in the pane's
// storage beyond GitHub's 14 days (a year kept), with referrers and popular pages for one repo.
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
const KEEP = 366;
const DAY = 86_400_000;
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** @typedef {[string, number, number]} Day */
/** @type {Record<string, { v: Day[], c: Day[] }>} */
let history = {};
/** @type {string[]} */
let repos = [];
/** @type {Record<string, string>} */
let errors = {};
let picked = '';
let seq = 0;

function problem(status, repo) {
  const where = repo ? ` for ${repo}` : '';
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403) return `GitHub answered 403${where} — traffic needs push or admin access`;
  if (status === 404) return `GitHub answered 404${where} — check the name and token access`;
  return `GitHub answered ${String(status)}${where}`;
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

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function get(path, repo) {
  const res = await dash.fetch(`https://api.github.com/repos/${repo}/traffic/${path}`, {
    headers: HEADERS,
    cache: 3600,
  });
  if (!res.ok) throw new Error(problem(res.status, repo));
  /** @type {any} */
  const body = await res.json();
  return body;
}

/** Merges GitHub's days into the saved ones; GitHub's numbers win for the days it still has. */
function merge(saved, fresh) {
  /** @type {Map<string, Day>} */
  const byDay = new Map();
  for (const d of Array.isArray(saved) ? saved : [])
    if (Array.isArray(d) && typeof d[0] === 'string')
      byDay.set(d[0], [d[0], Number(d[1]) || 0, Number(d[2]) || 0]);
  for (const d of Array.isArray(fresh) ? fresh : []) {
    const key = String(d?.timestamp ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/u.test(key))
      byDay.set(key, [key, Number(d?.count) || 0, Number(d?.uniques) || 0]);
  }
  return [...byDay.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-KEEP);
}

function periodDays() {
  return Number.parseInt(String(dash.props.period ?? '90'), 10) || 90;
}

/** Daily series over the period, days without traffic as zero, from the first saved day on. */
function series(days, n) {
  const today = Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
  const byDay = new Map(days.map((d) => [d[0], d]));
  const first = days.length ? Date.parse(days[0][0]) : today;
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const t = today - i * DAY;
    if (t < first) continue;
    const d = byDay.get(new Date(t).toISOString().slice(0, 10));
    out.push({ t, count: d ? d[1] : 0, uniques: d ? d[2] : 0 });
  }
  return out;
}

const sum = (list) => list.reduce((a, d) => a + d.count, 0);

function renderTable() {
  const n = periodDays();
  document.getElementById('period').textContent = `last ${String(n)} days`;
  document.getElementById('repos').replaceChildren(
    ...repos.map((repo) => {
      const tr = el('tr', repo === picked ? 'on' : '');
      const th = el('th');
      th.setAttribute('scope', 'row');
      const b = /** @type {HTMLButtonElement} */ (el('button', 'repo', repo));
      b.type = 'button';
      b.dataset.dashPrivate = '';
      b.setAttribute('aria-pressed', String(repo === picked));
      b.addEventListener('click', () => {
        if (picked === repo) return;
        picked = repo;
        renderTable();
        drawChart();
        void sources(repo);
      });
      th.append(b);
      tr.append(th);
      if (errors[repo]) {
        const td = el('td', 'err', errors[repo]);
        td.setAttribute('colspan', '2');
        tr.append(td);
        return tr;
      }
      const h = history[repo] ?? { v: [], c: [] };
      for (const list of [series(h.v, n), series(h.c, n)]) {
        const total = sum(list);
        const td = el('td', 'num', compact.format(total));
        td.dataset.dashPrivate = '';
        td.title = `${fmt.format(total)} over ${String(list.length)} days`;
        tr.append(td);
      }
      return tr;
    }),
  );
}

function drawChart() {
  const line = document.getElementById('line');
  const uline = document.getElementById('uline');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const clones = dash.props.metric === 'Clones';
  const what = clones ? 'clones' : 'views';
  const h = history[picked] ?? { v: [], c: [] };
  const list = series(clones ? h.c : h.v, periodDays());
  document.getElementById('pick').textContent = picked || '–';
  if (list.length < 2) {
    for (const p of [line, uline]) p.setAttribute('points', '');
    area.setAttribute('d', '');
    document.getElementById('y-high').textContent = '';
    document.getElementById('pick-sub').textContent = '';
    document.getElementById('range').textContent = picked ? 'Not enough days saved yet.' : '';
    chart.setAttribute('aria-label', 'Not enough days for a chart yet');
    return;
  }
  const top = Math.max(1, ...list.map((d) => d.count));
  const x = (i) => ((i / (list.length - 1)) * 300).toFixed(1);
  const y = (v) => (100 - (v / top) * 94).toFixed(1);
  const pts = list.map((d, i) => `${x(i)},${y(d.count)}`).join(' ');
  line.setAttribute('points', pts);
  uline.setAttribute('points', list.map((d, i) => `${x(i)},${y(d.uniques)}`).join(' '));
  area.setAttribute('d', `M0,100 L${pts.replaceAll(' ', ' L')} L300,100 Z`);
  document.getElementById('y-high').textContent = compact.format(top);
  const total = sum(list);
  const avg = total / list.length;
  document.getElementById('pick-sub').textContent =
    `${fmt.format(total)} ${what} · ${avg.toFixed(avg < 10 ? 1 : 0)} a day`;
  const best = list.reduce((a, b) => (b.count > a.count ? b : a));
  chart.setAttribute(
    'aria-label',
    `Daily ${what} of ${picked} from ${short.format(list[0].t)}: ${fmt.format(total)} in all, busiest ${short.format(best.t)} with ${fmt.format(best.count)}`,
  );
  document.getElementById('range').textContent =
    `${short.format(list[0].t)} – ${short.format(list[list.length - 1].t)} · ${what} filled, unique as a line · busiest ${short.format(best.t)} (${fmt.format(best.count)})`;
}

function rank(id, items, label) {
  const ol = document.getElementById(id);
  if (items.length === 0) {
    ol.replaceChildren(el('li', 'none', 'Nothing in the last 14 days.'));
    return;
  }
  const top = Math.max(1, ...items.map((i) => i.count));
  ol.replaceChildren(
    ...items.slice(0, 6).map((i) => {
      const li = el('li');
      const name = el('span', 'name', label(i));
      name.title = label(i);
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${String((i.count / top) * 100)}%`;
      bar.append(fill);
      const n = el('span', 'n', compact.format(i.count));
      n.title = `${fmt.format(i.count)} views, ${fmt.format(i.uniques)} unique`;
      n.dataset.dashPrivate = '';
      li.append(name, n, bar);
      return li;
    }),
  );
}

async function sources(repo) {
  const mine = ++seq;
  for (const id of ['referrers', 'paths'])
    document.getElementById(id).replaceChildren(el('li', 'none', 'Loading…'));
  try {
    const [refs, paths] = await Promise.all([
      get('popular/referrers', repo),
      get('popular/paths', repo),
    ]);
    if (mine !== seq) return;
    const clean = (list) =>
      (Array.isArray(list) ? list : []).map((i) => ({
        ...i,
        count: Number(i?.count) || 0,
        uniques: Number(i?.uniques) || 0,
      }));
    rank('referrers', clean(refs), (i) => String(i.referrer ?? ''));
    rank('paths', clean(paths), (i) => {
      const path = String(i.path ?? '');
      const prefix = `/${repo}`;
      return path.startsWith(prefix) ? path.slice(prefix.length) || '/' : path;
    });
  } catch (err) {
    if (mine !== seq) return;
    const text = err instanceof Error && !('code' in err) ? err.message : failure(err);
    for (const id of ['referrers', 'paths'])
      document.getElementById(id).replaceChildren(el('li', 'none', text));
  }
}

async function load() {
  repos = [
    ...new Set(
      (Array.isArray(dash.props.repos) ? dash.props.repos : [])
        .map((r) => String(r).trim())
        .filter((r) => REPO.test(r) && r !== 'owner/repo'),
    ),
  ].slice(0, 5);
  if (repos.length === 0) {
    note.textContent = 'Add repositories as owner/repo in the pane settings';
    renderTable();
    drawChart();
    return;
  }
  errors = {};
  try {
    for (const repo of repos) {
      if (history[repo]) continue;
      /** @type {any} */
      const saved = await dash.storage.get(`t:${repo}`);
      history[repo] = {
        v: Array.isArray(saved?.v) ? saved.v : [],
        c: Array.isArray(saved?.c) ? saved.c : [],
      };
    }
    await Promise.all(
      repos.map(async (repo) => {
        try {
          const [views, clones] = await Promise.all([get('views', repo), get('clones', repo)]);
          const next = {
            v: merge(history[repo].v, views?.views),
            c: merge(history[repo].c, clones?.clones),
          };
          const changed = JSON.stringify(next) !== JSON.stringify(history[repo]);
          history[repo] = next;
          if (changed) await dash.storage.set(`t:${repo}`, next);
        } catch (err) {
          errors[repo] = err instanceof Error && !('code' in err) ? err.message : failure(err);
        }
      }),
    );
    const ok = repos.filter((r) => !errors[r]);
    if (!ok.includes(picked)) picked = ok[0] ?? '';
    const saved = Math.max(0, ...repos.map((r) => history[r]?.v.length ?? 0));
    note.textContent = `${String(saved)} days saved · updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderTable();
    drawChart();
    if (picked) await sources(picked);
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
