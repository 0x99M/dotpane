// Up to five pub.dev packages compared every hour (30-day downloads, likes, points), a downloads
// chart built from one saved reading per package per day, and the picked package's releases.
const NAME = /^[a-z][a-z0-9_]*$/u;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const note = document.getElementById('note');
const list = document.getElementById('pkgs');
const KEEP_DAYS = 365;

/** @type {{ name: string, downloads: number, likes: number, points: string, error: string }[]} */
let pkgs = [];
/** @type {Record<string, [string, number][]>} */
let history = {};
let picked = '';
let seq = 0;

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'pub.dev took too long to answer';
    default:
      return err?.code
        ? `Could not reach pub.dev (${String(err.code)})`
        : 'Could not read pub.dev’s answer';
  }
}

const problem = (status) =>
  status === 404 ? 'no package by that name' : `pub.dev answered ${String(status)}`;
const num = (n) => (Number.isFinite(n) ? compact.format(n) : '–');

function cell(text, cls) {
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = text;
  return span;
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 60) return `${String(days)} d ago`;
  if (days < 730) return `${String(Math.round(days / 30.4))} mo ago`;
  return `${String(Math.round(days / 365))} y ago`;
}

/** Saves today's 30-day count for a package, one reading per day, the last year kept. */
async function remember(name, downloads) {
  if (!Number.isFinite(downloads)) return;
  const today = new Date().toISOString().slice(0, 10);
  const past = (history[name] ?? []).filter(
    (p) => Array.isArray(p) && typeof p[0] === 'string' && Number.isFinite(p[1]),
  );
  const last = past[past.length - 1];
  if (last && last[0] === today && last[1] === downloads) return;
  const next = [
    ...past.filter((p) => p[0] !== today),
    /** @type {[string, number]} */ ([today, downloads]),
  ]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-KEEP_DAYS);
  history[name] = next;
  await dash.storage.set(`snap:${name}`, next);
}

function renderList() {
  const top = Math.max(1, ...pkgs.map((p) => (Number.isFinite(p.downloads) ? p.downloads : 0)));
  list.replaceChildren(
    ...pkgs.map((p) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pkg';
      b.setAttribute('aria-pressed', String(p.name === picked));
      b.addEventListener('click', () => {
        if (p.error || p.name === picked) return;
        picked = p.name;
        renderList();
        drawHistory();
        void releases(p.name);
      });
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = `${String(p.error ? 0 : Math.max(2, (p.downloads / top) * 100))}%`;
      bar.append(fill);
      b.append(
        cell(p.name, 'name'),
        cell(p.error ? '' : num(p.downloads), 'total'),
        bar,
        cell(p.error || `${num(p.likes)} likes · ${p.points} points`, p.error ? 'err' : 'meta'),
      );
      b.title = p.error || `${full.format(p.downloads)} downloads in 30 days`;
      li.append(b);
      return li;
    }),
  );
}

function drawHistory() {
  const line = document.getElementById('line');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const points = (history[picked] ?? [])
    .map(([d, v]) => ({ t: Date.parse(d), v }))
    .filter((p) => Number.isFinite(p.t));
  const range = document.getElementById('range');
  if (points.length < 2) {
    line.setAttribute('points', '');
    area.setAttribute('d', '');
    document.getElementById('y-high').textContent = '';
    document.getElementById('y-low').textContent = '';
    chart.setAttribute('aria-label', 'Not enough saved readings for a chart yet');
    range.textContent = picked
      ? 'The chart starts today: one reading of the 30-day count is saved each day.'
      : '';
    return;
  }
  const values = points.map((p) => p.v);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const t0 = points[0].t;
  const span = Math.max(points[points.length - 1].t - t0, 1);
  const xy = points.map((p) => [
    ((p.t - t0) / span) * 300,
    100 - ((p.v - low) / Math.max(high - low, 1)) * 92 - 4,
  ]);
  const pts = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  line.setAttribute('points', pts);
  area.setAttribute('d', `M0,100 L${pts.replaceAll(' ', ' L')} L300,100 Z`);
  document.getElementById('y-high').textContent = num(high);
  document.getElementById('y-low').textContent = num(low);
  const change = values[values.length - 1] - values[0];
  const pct = values[0] > 0 ? (change / values[0]) * 100 : 0;
  chart.setAttribute(
    'aria-label',
    `30-day downloads of ${picked} from ${short.format(t0)}: ${full.format(values[0])} to ${full.format(values[values.length - 1])}`,
  );
  range.textContent = `${short.format(t0)} – ${short.format(points[points.length - 1].t)} · ${String(points.length)} readings · ${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`;
}

function clearReleases(text) {
  document.getElementById('years').replaceChildren();
  const recent = document.getElementById('recent');
  if (text) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = text;
    recent.replaceChildren(li);
  } else recent.replaceChildren();
}

async function releases(name) {
  const mine = ++seq;
  document.getElementById('pick').textContent = name;
  document.getElementById('pick-sub').textContent = '';
  clearReleases('Loading releases…');
  try {
    const res = await dash.fetch(`https://pub.dev/api/packages/${name}`, { cache: 3600 });
    if (mine !== seq) return;
    if (!res.ok) return clearReleases(`Releases: ${problem(res.status)}`);
    /** @type {any} */
    const body = await res.json();
    if (mine !== seq) return;
    const all = (Array.isArray(body?.versions) ? body.versions : [])
      .map((v) => ({ version: String(v?.version ?? ''), at: Date.parse(v?.published) }))
      .filter((v) => v.version && Number.isFinite(v.at))
      .sort((a, b) => a.at - b.at);
    if (all.length === 0) return clearReleases('No releases to show.');
    const year = all.filter((v) => v.at > Date.now() - 365 * 86_400_000);
    const gap =
      year.length > 1
        ? Math.round((year[year.length - 1].at - year[0].at) / 86_400_000 / (year.length - 1))
        : NaN;
    const latest = String(body?.latest?.version ?? all[all.length - 1].version);
    document.getElementById('pick-sub').textContent = [
      `v${latest}`,
      `${String(all.length)} releases`,
      Number.isFinite(gap)
        ? `one every ${String(gap)} d this year`
        : `last ${ago(all[all.length - 1].at)}`,
    ].join(' · ');
    const now = new Date().getUTCFullYear();
    const years = Array.from({ length: 6 }, (_, i) => now - i);
    const counts = years.map(
      (y) => all.filter((v) => new Date(v.at).getUTCFullYear() === y).length,
    );
    const top = Math.max(1, ...counts);
    document.getElementById('years').replaceChildren(
      ...years.map((y, i) => {
        const li = document.createElement('li');
        const bar = document.createElement('span');
        bar.className = 'bar';
        const fill = document.createElement('span');
        fill.style.width = `${String((counts[i] / top) * 100)}%`;
        bar.append(fill);
        li.append(cell(String(y), 'year'), bar, cell(String(counts[i]), 'count'));
        li.title = `${String(counts[i])} releases in ${String(y)}`;
        return li;
      }),
    );
    document.getElementById('recent').replaceChildren(
      ...all
        .slice(-8)
        .reverse()
        .map((v) => {
          const li = document.createElement('li');
          li.append(cell(v.version, 'v'), cell(date.format(new Date(v.at)), 'd'));
          return li;
        }),
    );
  } catch (err) {
    if (mine === seq) clearReleases(failure(err));
  }
}

async function load() {
  const names = [
    ...new Set(
      (Array.isArray(dash.props.packages) ? dash.props.packages : [])
        .map((p) => String(p).trim().toLowerCase())
        .filter((p) => NAME.test(p)),
    ),
  ].slice(0, 5);
  if (names.length === 0) {
    pkgs = [];
    renderList();
    note.textContent = 'Add pub.dev package names in the pane settings';
    return;
  }
  try {
    for (const name of names) {
      if (history[name]) continue;
      const saved = await dash.storage.get(`snap:${name}`);
      history[name] = Array.isArray(saved) ? /** @type {[string, number][]} */ (saved) : [];
    }
    pkgs = await Promise.all(
      names.map(async (name) => {
        const res = await dash.fetch(`https://pub.dev/api/packages/${name}/score`, {
          cache: 3600,
        });
        if (!res.ok)
          return { name, downloads: NaN, likes: NaN, points: '', error: problem(res.status) };
        /** @type {any} */
        const body = await res.json();
        const granted = Number(body?.grantedPoints);
        const max = Number(body?.maxPoints);
        return {
          name,
          downloads: body?.downloadCount30Days === null ? NaN : Number(body?.downloadCount30Days),
          likes: Number(body?.likeCount),
          points: Number.isFinite(granted)
            ? `${String(granted)}${Number.isFinite(max) ? `/${String(max)}` : ''}`
            : '–',
          error: '',
        };
      }),
    );
    for (const p of pkgs) if (!p.error) await remember(p.name, p.downloads);
    pkgs.sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0));
    const ok = pkgs.filter((p) => !p.error);
    if (!ok.some((p) => p.name === picked)) picked = ok[0]?.name ?? '';
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderList();
    drawHistory();
    if (picked) await releases(picked);
    else clearReleases('None of these packages was found.');
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
