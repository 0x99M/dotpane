// Codecov coverage of a repository every 30 minutes: a daily chart over 30–180 days with the
// change, coverage per folder (sorted by missed lines, open a folder to drill in) and per flag.
const note = document.getElementById('note');
const rows = document.getElementById('rows');
const crumbs = document.getElementById('crumbs');
const tabs = {
  folders: document.getElementById('tab-folders'),
  flags: document.getElementById('tab-flags'),
};
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const SERVICES = ['github', 'gitlab', 'bitbucket'];
const HEADERS = { authorization: 'Bearer {{secrets.CODECOV_TOKEN}}', accept: 'application/json' };
const fmt = new Intl.NumberFormat('en-US');

let base = '';
let branch = '';
let scope = '';
let tab = 'folders';
let path = '';
/** @type {any[] | null} */
let folder = null;
/** @type {any[] | null} */
let flags = null;

function problem(status) {
  if (status === 401) return 'Codecov answered 401 — check the token';
  if (status === 403) return 'Codecov answered 403 — the token has no access to this repository';
  if (status === 404) return 'Codecov answered 404 — check the repository, branch and code host';
  if (status === 429) return 'Codecov answered 429 — too many calls, trying again later';
  return `Codecov answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Codecov token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Codecov took too long to answer';
    default:
      return err?.code
        ? `Could not reach Codecov (${String(err.code)})`
        : 'Could not read Codecov’s answer';
  }
}

function say(err) {
  note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
}

async function get(url, cache) {
  const res = await dash.fetch(url, cache ? { headers: HEADERS, cache } : { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

function day(time) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
    new Date(time),
  );
}

function drawTrend(points, days) {
  const line = document.getElementById('line');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const delta = document.getElementById('delta');
  if (points.length < 2) {
    line.setAttribute('points', '');
    area.setAttribute('d', '');
    chart.setAttribute('aria-label', 'Not enough coverage history to draw a chart');
    document.getElementById('y-high').textContent = '';
    document.getElementById('y-low').textContent = '';
    document.getElementById('range').textContent = 'Not enough history yet.';
    delta.textContent = '';
    return;
  }
  const values = points.map((p) => p.v);
  const low = Math.floor(Math.min(...values) - 0.5);
  const high = Math.ceil(Math.max(...values) + 0.5);
  const t0 = points[0].t;
  const span = Math.max(points[points.length - 1].t - t0, 1);
  const xy = points.map((p) => [
    ((p.t - t0) / span) * 300,
    100 - ((p.v - low) / Math.max(high - low, 0.1)) * 96 - 2,
  ]);
  const pts = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  line.setAttribute('points', pts);
  area.setAttribute('d', `M0,100 L${pts.replaceAll(' ', ' L')} L300,100 Z`);
  document.getElementById('y-high').textContent = `${String(high)}%`;
  document.getElementById('y-low').textContent = `${String(low)}%`;
  const change = values[values.length - 1] - values[0];
  delta.textContent = `${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(2)} pts`;
  delta.className = `delta${Math.abs(change) < 0.005 ? '' : change > 0 ? ' up' : ' down'}`;
  chart.setAttribute(
    'aria-label',
    `Coverage over ${String(days)} days, from ${values[0].toFixed(2)}% to ${values[values.length - 1].toFixed(2)}%, lowest ${Math.min(...values).toFixed(2)}%, highest ${Math.max(...values).toFixed(2)}%`,
  );
  document.getElementById('range').textContent =
    `${day(points[0].t)} – ${day(points[points.length - 1].t)} · daily average, ${String(points.length)} days with uploads`;
}

function bar(pct) {
  const outer = document.createElement('span');
  outer.className = 'bar';
  const inner = document.createElement('span');
  inner.style.width = `${String(Math.max(0, Math.min(100, pct)))}%`;
  outer.append(inner);
  return outer;
}

function cell(text, cls) {
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = text;
  return span;
}

function row(name, pct, miss, onOpen) {
  const el = document.createElement(onOpen ? 'button' : 'div');
  el.className = 'row';
  if (onOpen) {
    /** @type {HTMLButtonElement} */ (el).type = 'button';
    el.addEventListener('click', onOpen);
    el.setAttribute('aria-label', `Open ${name}, ${pct.toFixed(1)}% covered`);
  }
  const nameEl = cell(onOpen ? `${name}/` : name, 'name');
  nameEl.title = name;
  el.append(
    nameEl,
    bar(pct),
    cell(Number.isFinite(pct) ? `${pct.toFixed(1)}%` : '–', `pct${pct < 70 ? ' low' : ''}`),
    cell(miss, 'miss'),
  );
  const li = document.createElement('li');
  li.append(el);
  return li;
}

function empty(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}

function render() {
  for (const [name, button] of Object.entries(tabs))
    button.setAttribute('aria-selected', String(name === tab));
  rows.setAttribute('aria-labelledby', tabs[tab].id);
  if (tab === 'flags') {
    crumbs.replaceChildren();
    if (!flags) return rows.replaceChildren(empty('Loading flags…'));
    if (flags.length === 0) return rows.replaceChildren(empty('This repository uploads no flags.'));
    rows.replaceChildren(
      ...[...flags]
        .sort((a, b) => Number(b.coverage) - Number(a.coverage))
        .map((f) => row(String(f.flag_name ?? 'flag'), Number(f.coverage), '', null)),
    );
    return;
  }
  if (path) {
    const up = document.createElement('button');
    up.type = 'button';
    up.textContent = '↑ Up';
    up.setAttribute('aria-label', 'Up one folder');
    up.addEventListener('click', () => open(path.split('/').slice(0, -1).join('/')));
    const where = document.createElement('span');
    where.textContent = path;
    where.title = path;
    crumbs.replaceChildren(up, where);
  } else crumbs.replaceChildren();
  if (!folder) return rows.replaceChildren(empty('Loading folders…'));
  if (folder.length === 0) return rows.replaceChildren(empty('No files with coverage here.'));
  rows.replaceChildren(
    ...[...folder]
      .sort((a, b) => (Number(b.misses) || 0) - (Number(a.misses) || 0))
      .map((e) =>
        row(
          String(e.name ?? ''),
          Number(e.coverage),
          `${fmt.format(Number(e.misses) || 0)} missed`,
          Array.isArray(e.children) ? () => open(String(e.full_path ?? '')) : null,
        ),
      ),
  );
}

async function loadFolder(at) {
  const q = new URLSearchParams({ depth: '2' });
  if (at) q.set('path', at);
  if (branch) q.set('branch', branch);
  const body = await get(`${base}/report/tree?${q.toString()}`, 1800);
  return Array.isArray(body) ? body.filter((e) => e && e.name) : [];
}

let seq = 0;

/** Shows the folder at `at`; on the first load a root that is one folder opens that folder. */
async function open(at, auto = false) {
  const mine = ++seq;
  path = at;
  folder = null;
  render();
  try {
    let entries = await loadFolder(at);
    let where = at;
    const only = entries.length === 1 ? entries[0] : null;
    if (auto && !at && Array.isArray(only?.children) && only.full_path) {
      where = String(only.full_path);
      entries = await loadFolder(where);
    }
    if (mine !== seq) return;
    path = where;
    folder = entries;
    render();
  } catch (err) {
    if (mine === seq) say(err);
  }
}

async function load() {
  const service = SERVICES.includes(String(dash.props.service))
    ? String(dash.props.service)
    : 'github';
  const repo = String(dash.props.repo ?? '').trim();
  branch = String(dash.props.branch ?? '').trim();
  const days = Number.parseInt(String(dash.props.days ?? '90'), 10) || 90;
  document.getElementById('repo').textContent = repo || 'Coverage trends';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  const [owner, name] = repo.split('/');
  base = `https://api.codecov.io/api/v2/${service}/${owner}/repos/${name}`;
  if (scope !== `${base}|${branch}`) {
    scope = `${base}|${branch}`;
    path = '';
    folder = null;
    flags = null;
  }
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  const q = new URLSearchParams({
    interval: days > 90 ? '7d' : '1d',
    start_date: start.toISOString().slice(0, 10),
    end_date: end.toISOString().slice(0, 10),
    page_size: '100',
  });
  if (branch) q.set('branch', branch);
  try {
    const [repoBody, trend, flagBody] = await Promise.all([
      get(branch ? `${base}/branches/${encodeURIComponent(branch)}/` : `${base}/`),
      get(`${base}/coverage/?${q.toString()}`, 1800),
      get(`${base}/flags/?page_size=100`, 1800),
    ]);
    const totals = branch ? repoBody?.head_commit?.totals : repoBody?.totals;
    const pct = Number(totals?.coverage);
    document.getElementById('pct').textContent = Number.isFinite(pct) ? pct.toFixed(2) : '–';
    document.getElementById('branch').textContent = branch || String(repoBody?.branch ?? '');
    const points = (Array.isArray(trend?.results) ? trend.results : [])
      .map((r) => ({ t: Date.parse(r.timestamp), v: Number(r.avg) }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
      .sort((a, b) => a.t - b.t);
    drawTrend(points, days);
    flags = Array.isArray(flagBody?.results)
      ? flagBody.results.filter((f) => f && f.flag_name)
      : [];
    note.textContent = totals
      ? `${fmt.format(Number(totals.misses) || 0)} of ${fmt.format(Number(totals.lines) || 0)} lines missed`
      : 'No coverage uploaded yet.';
    render();
    await open(path, folder === null && path === '');
  } catch (err) {
    say(err);
  }
}

for (const [name, button] of Object.entries(tabs))
  button.addEventListener('click', () => {
    tab = name;
    render();
  });

render();
dash.refresh(1800, load);
dash.onProps(load);
