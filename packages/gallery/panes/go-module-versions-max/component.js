// Puts several Go modules on one release timeline: the latest version from the Go module proxy and
// every tagged release with its date from deps.dev. Releases are rare; it asks every 6 hours.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const PATH = /^[a-z0-9][a-z0-9._~/-]*$/iu;
const SEMVER = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?(?:\+[0-9a-z.-]+)?$/iu;
const PSEUDO = /\d{14}-[0-9a-f]{12}$/u;
const DAY = 86_400_000;
const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

/** @type {{ module: string, latest: string, latestTime: number, releases: { v: string, t: number, minor: boolean }[], error: string }[]} */
let modules = [];
let selected = '';
let from = 0;

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'hit the per-minute call limit — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'hit the monthly call limit';
    case 'PROXY_TIMEOUT':
      return 'took too long to answer';
    default:
      return err?.code ? `could not be reached (${err.code})` : 'could not be read';
  }
}

function escape(text) {
  return text.replace(/[A-Z]/gu, (c) => `!${c.toLowerCase()}`);
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (days < 1) return 'today';
  if (days < 60) return `${days} d ago`;
  if (days < 730) return `${Math.round(days / 30.4)} mo ago`;
  return `${Math.round(days / 365.25)} y ago`;
}

async function latestOf(module) {
  try {
    const res = await dash.fetch(`https://proxy.golang.org/${escape(module)}/@latest`, {
      cache: 3600,
    });
    if (!res.ok) return { version: '', time: NaN, status: res.status };
    /** @type {{ Version: string, Time: string }} */
    const body = await res.json();
    return { version: String(body.Version ?? ''), time: Date.parse(body.Time), status: 200 };
  } catch {
    return { version: '', time: NaN, status: 0 };
  }
}

async function historyOf(module, withPre) {
  const res = await dash.fetch(
    `https://api.deps.dev/v3/systems/go/packages/${encodeURIComponent(module)}`,
    { cache: 3600 },
  );
  if (res.status === 404) return [];
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  /** @type {{ versions?: { versionKey: { version: string }, publishedAt?: string }[] }} */
  const body = await res.json();
  return (body.versions ?? [])
    .map((x) => ({ v: String(x.versionKey?.version ?? ''), t: Date.parse(x.publishedAt ?? '') }))
    .filter((x) => Number.isFinite(x.t) && !PSEUDO.test(x.v))
    .map((x) => ({ ...x, m: SEMVER.exec(x.v) }))
    .filter((x) => x.m && (withPre || !x.m[4]))
    .map((x) => ({ v: x.v, t: x.t, minor: x.m[3] === '0' }))
    .sort((a, b) => a.t - b.t);
}

async function loadOne(module, withPre) {
  const [latest, history] = await Promise.all([
    latestOf(module),
    historyOf(module, withPre).catch((err) => err),
  ]);
  const item = { module, latest: latest.version, latestTime: latest.time, releases: [], error: '' };
  if (Array.isArray(history)) item.releases = history;
  else if (history?.status) item.error = `deps.dev answered ${history.status}`;
  else item.error = `deps.dev ${failure(history)}`;
  if (!latest.version) {
    if (latest.status === 404 || latest.status === 410) item.error = 'Not on the Go proxy';
    else if (!item.error && item.releases.length === 0) item.error = 'No answer from the Go proxy';
    const last = item.releases.at(-1);
    if (last) Object.assign(item, { latest: last.v, latestTime: last.t });
  }
  return item;
}

function track(item) {
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(SVG, 'svg'));
  svg.setAttribute('class', 'track');
  svg.setAttribute('viewBox', '0 0 300 20');
  svg.setAttribute('preserveAspectRatio', 'none');
  const span = Date.now() - from;
  const inside = item.releases.filter((r) => r.t >= from);
  for (const r of inside) {
    const x = (((r.t - from) / span) * 298 + 1).toFixed(1);
    const line = document.createElementNS(SVG, 'line');
    const newest = r.v === item.latest;
    line.setAttribute('class', `mark${r.minor ? ' minor' : ''}${newest ? ' newest' : ''}`);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.setAttribute('y1', r.minor || newest ? '2' : '9');
    line.setAttribute('y2', '20');
    svg.append(line);
  }
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `${item.module}: ${inside.length} releases in the window${inside.length ? `, the last on ${date.format(inside.at(-1).t)}` : ''}`,
  );
  return svg;
}

function drawTicks() {
  const ticks = document.getElementById('ticks');
  const span = Date.now() - from;
  const first = new Date(from).getUTCFullYear() + 1;
  const marks = [];
  for (let y = first; y <= new Date().getUTCFullYear(); y++) {
    const at = (Date.UTC(y, 0, 1) - from) / span;
    if (at < 0.04 || at > 0.96) continue;
    const s = document.createElement('span');
    s.style.left = `${(at * 100).toFixed(1)}%`;
    s.textContent = String(y);
    marks.push(s);
  }
  ticks.replaceChildren(...marks);
}

function drawRows() {
  rowsEl.replaceChildren(
    ...modules.map((item) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row';
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-pressed', String(item.module === selected));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.module.replace(
        /^(github\.com|golang\.org|google\.golang\.org)\//u,
        '',
      );
      name.title = item.module;
      const latest = document.createElement('span');
      latest.className = 'latest';
      latest.textContent = item.latest || (item.error ? '' : '–');
      if (Number.isFinite(item.latestTime)) {
        const small = document.createElement('small');
        small.textContent = ` ${ago(item.latestTime)}`;
        latest.append(small);
      } else if (item.error) {
        const small = document.createElement('small');
        small.textContent = item.error;
        latest.append(small);
      }
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = String(item.releases.filter((r) => r.t >= from).length);
      count.title = 'Releases in the window';
      b.append(name, latest, track(item), count);
      b.addEventListener('click', () => {
        selected = item.module;
        drawRows();
        drawDetail();
      });
      return b;
    }),
  );
}

function drawDetail() {
  const item = modules.find((m) => m.module === selected);
  const title = document.getElementById('detail-title');
  const stats = document.getElementById('detail-stats');
  const list = document.getElementById('detail-list');
  if (!item) {
    title.textContent = 'Pick a module';
    stats.textContent = '';
    list.replaceChildren();
    return;
  }
  title.textContent = item.module;
  const inside = item.releases.filter((r) => r.t >= from);
  if (inside.length >= 2) {
    const every = Math.round((inside.at(-1).t - inside[0].t) / DAY / (inside.length - 1));
    const minors = inside.filter((r) => r.minor).length;
    stats.textContent = `${inside.length} releases in the window, ${minors} of them minor or major · one every ${every} days on average`;
  } else {
    stats.textContent =
      inside.length === 1 ? 'One release in the window' : item.error || 'No releases in the window';
  }
  const recent = item.releases.slice(-12).reverse();
  list.replaceChildren(
    ...recent.map((r, i) => {
      const li = document.createElement('li');
      const v = document.createElement('span');
      v.className = 'v';
      v.textContent = r.v;
      const d = document.createElement('span');
      d.className = 'd';
      const before = recent[i + 1];
      const gap = before ? ` · +${Math.max(0, Math.round((r.t - before.t) / DAY))} d` : '';
      d.textContent = `${date.format(r.t)}${gap}`;
      li.append(v, d);
      return li;
    }),
  );
}

async function load() {
  const years = Number.parseInt(String(dash.props.years ?? '2'), 10) || 2;
  from = Date.now() - years * 365.25 * DAY;
  document.getElementById('range').textContent = `Last ${years} year${years === 1 ? '' : 's'}`;
  drawTicks();
  const list = (Array.isArray(dash.props.modules) ? dash.props.modules : [])
    .map((m) => String(m).trim())
    .filter((m) => PATH.test(m) && !m.includes('..') && !m.includes('//') && !m.endsWith('/'));
  const wanted = [...new Set(list)].slice(0, 10);
  if (wanted.length === 0) {
    modules = [];
    drawRows();
    drawDetail();
    note.textContent = 'Add Go module paths in the pane settings';
    return;
  }
  try {
    const withPre = dash.props.prereleases === true;
    modules = await Promise.all(wanted.map((m) => loadOne(m, withPre)));
    if (!modules.some((m) => m.module === selected)) selected = modules[0].module;
    drawRows();
    drawDetail();
    note.textContent = '';
  } catch (err) {
    note.textContent = `The module data ${failure(err)}`;
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
