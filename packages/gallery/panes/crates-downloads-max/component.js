// Compares several Rust crates from crates.io and charts 90 days of daily downloads, split by
// version, for the one picked. crates.io counts once a day; it asks every 6 hours, cached 1 hour.
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/iu;
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const short = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const note = document.getElementById('note');
const chart = document.getElementById('chart');

/** @type {{ name: string, recent: number, total: number, version: string, published: number, error: string }[]} */
let crates = [];
let picked = '';
/** @type {Map<string, any>} */
const series = new Map();

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'crates.io took too long to answer';
    default:
      return err?.code
        ? `Could not reach crates.io (${err.code})`
        : 'Could not read crates.io’s answer';
  }
}

function age(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (days < 1) return 'today';
  if (days < 60) return `${days} d`;
  if (days < 730) return `${Math.round(days / 30.4)} mo`;
  return `${Math.round(days / 365.25)} y`;
}

async function info(name) {
  const item = { name, recent: NaN, total: NaN, version: '', published: NaN, error: '' };
  try {
    const res = await dash.fetch(
      `https://crates.io/api/v1/crates/${encodeURIComponent(name)}?include=default_version,downloads`,
      { cache: 3600 },
    );
    if (!res.ok) {
      item.error = res.status === 404 ? 'not on crates.io' : `answered ${res.status}`;
      return item;
    }
    /** @type {any} */
    const body = await res.json();
    item.recent = Number(body.crate?.recent_downloads ?? NaN);
    item.total = Number(body.crate?.downloads ?? NaN);
    item.version = String(body.crate?.default_version ?? body.crate?.max_stable_version ?? '');
    const v = (body.versions ?? []).find((x) => x.num === item.version) ?? body.versions?.[0];
    item.published = Date.parse(v?.created_at ?? '');
  } catch (err) {
    item.error = err?.code ? `failed (${err.code})` : 'could not be read';
  }
  return item;
}

function drawTable() {
  const top = Math.max(...crates.map((c) => (Number.isFinite(c.recent) ? c.recent : 0)), 1);
  const best = crates.reduce((a, c) => (c.recent > (a?.recent ?? -1) ? c : a), null);
  document.getElementById('crates').replaceChildren(
    ...crates.map((c) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = c === best ? 'crate top' : 'crate';
      b.setAttribute('aria-pressed', String(c.name === picked));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = c.name;
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.max(((Number.isFinite(c.recent) ? c.recent : 0) / top) * 100, 0.5).toFixed(1)}%`;
      track.append(fill);
      const recent = document.createElement('span');
      recent.className = 'num';
      recent.textContent = Number.isFinite(c.recent) ? compact.format(c.recent) : '–';
      recent.title = Number.isFinite(c.recent) ? `${full.format(c.recent)} in 90 days` : '';
      const all = document.createElement('span');
      all.className = 'num all';
      all.textContent = Number.isFinite(c.total) ? compact.format(c.total) : '–';
      all.title = Number.isFinite(c.total) ? `${full.format(c.total)} in all` : '';
      const ver = document.createElement('span');
      ver.className = 'ver';
      ver.textContent = c.error
        ? c.error
        : `${c.version}${Number.isFinite(c.published) ? ` · ${age(c.published)}` : ''}`;
      b.append(name, track, recent, all, ver);
      b.addEventListener('click', () => {
        picked = c.name;
        drawTable();
        void drawChart();
      });
      li.append(b);
      return li;
    }),
  );
}

async function downloads(name) {
  if (series.has(name)) return series.get(name);
  const res = await dash.fetch(
    `https://crates.io/api/v1/crates/${encodeURIComponent(name)}/downloads?include=versions`,
    { cache: 3600 },
  );
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  const body = await res.json();
  series.set(name, body);
  return body;
}

async function drawChart() {
  const name = picked;
  document.getElementById('pick').textContent = name
    ? `${name} · downloads per day`
    : 'Pick a crate';
  const change = document.getElementById('change');
  change.replaceChildren();
  chart.replaceChildren();
  document.getElementById('legend').replaceChildren();
  if (!name) return;
  /** @type {{ version_downloads?: { version: number, downloads: number, date: string }[], versions?: { id: number, num: string, created_at: string }[], meta?: { extra_downloads?: { date: string, downloads: number }[] } }} */
  let body;
  try {
    body = await downloads(name);
  } catch (err) {
    change.textContent = err.status ? `crates.io answered ${err.status}` : failure(err);
    return;
  }
  if (name !== picked) return;
  const nums = new Map((body.versions ?? []).map((v) => [v.id, v]));
  const byVersion = new Map();
  for (const r of body.version_downloads ?? [])
    byVersion.set(r.version, (byVersion.get(r.version) ?? 0) + (Number(r.downloads) || 0));
  const top = [...byVersion]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => id)
    .sort((a, b) =>
      String(nums.get(b)?.created_at ?? '').localeCompare(String(nums.get(a)?.created_at ?? '')),
    );
  const dates = new Map();
  const row = (date) => {
    if (!dates.has(date)) dates.set(date, new Array(top.length + 1).fill(0));
    return dates.get(date);
  };
  for (const r of body.version_downloads ?? []) {
    const at = top.indexOf(r.version);
    row(r.date)[at >= 0 ? at : top.length] += Number(r.downloads) || 0;
  }
  for (const r of body.meta?.extra_downloads ?? [])
    row(r.date)[top.length] += Number(r.downloads) || 0;
  const days = [...dates].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (days.length === 0) {
    change.textContent = 'No downloads in the last 90 days';
    return;
  }
  const totals = days.map(([, parts]) => parts.reduce((a, b) => a + b, 0));
  const high = Math.max(...totals, 1);
  const width = 300 / days.length;
  for (const [i, [, parts]] of days.entries()) {
    let y = 100;
    for (const [k, v] of parts.entries()) {
      if (!v) continue;
      const h = (v / high) * 96;
      y -= h;
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('class', `s${k === top.length ? 5 : k}`);
      rect.setAttribute('x', (i * width).toFixed(2));
      rect.setAttribute('y', y.toFixed(2));
      rect.setAttribute('width', Math.max(width - 0.4, 0.3).toFixed(2));
      rect.setAttribute('height', h.toFixed(2));
      chart.append(rect);
    }
  }
  const last30 = totals.slice(-30).reduce((a, b) => a + b, 0);
  const prev30 = totals.slice(-60, -30).reduce((a, b) => a + b, 0);
  change.append(`${compact.format(last30)} in the last 30 days`);
  if (prev30 > 0) {
    const pct = Math.round(((last30 - prev30) / prev30) * 1000) / 10;
    const span = document.createElement('span');
    span.className = pct >= 0 ? 'up' : 'down';
    span.textContent = `${pct >= 0 ? '+' : ''}${pct}%`;
    change.append(' · ', span, ' on the 30 before');
  }
  const day = (key) => short.format(new Date(`${key}T00:00:00Z`));
  chart.setAttribute(
    'aria-label',
    `${name}: downloads per day from ${day(days[0][0])} to ${day(days.at(-1)[0])}, ${full.format(last30)} in the last 30 days`,
  );
  const labels = [...top.map((id) => nums.get(id)?.num ?? 'unknown'), 'other versions'];
  document.getElementById('legend').replaceChildren(
    ...labels.map((label, k) => {
      const li = document.createElement('li');
      const i = document.createElement('i');
      i.className = `s${k === top.length ? 5 : k}`;
      li.append(i, label);
      return li;
    }),
  );
}

async function load() {
  const names = (Array.isArray(dash.props.crates) ? dash.props.crates : [])
    .map((c) => String(c).trim().toLowerCase())
    .filter((c) => NAME.test(c));
  const wanted = [...new Set(names)].slice(0, 8);
  series.clear();
  if (wanted.length === 0) {
    crates = [];
    picked = '';
    drawTable();
    await drawChart();
    note.textContent = 'Add crate names in the pane settings';
    return;
  }
  crates = await Promise.all(wanted.map(info));
  if (!crates.some((c) => c.name === picked))
    picked = (crates.find((c) => !c.error) ?? crates[0]).name;
  drawTable();
  const bad = crates.filter((c) => c.error).length;
  note.textContent = bad === crates.length ? 'crates.io did not answer for any crate' : '';
  await drawChart();
}

dash.refresh(21_600, load);
dash.onProps(load);
