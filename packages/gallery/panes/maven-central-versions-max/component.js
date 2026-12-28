// Compares several Maven Central artifacts (latest version, age, releases in a year) and shows the
// picked one's release history, license and advisories, from deps.dev. Asks every 6 hours.
const COORD = /^[a-z0-9_.-]+:[a-z0-9_.-]+$/iu;
const PRE = /[.-](alpha|beta|rc|cr|m|milestone|snapshot|preview|ea|dev)[.-]?\d*([.-]|$)/iu;
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const API = 'https://api.deps.dev/v3/systems/maven/packages/';
const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
const month = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const note = document.getElementById('note');

/** @type {{ coord: string, versions: { v: string, t: number }[], latest: { v: string, t: number } | null, error: string }[]} */
let items = [];
let picked = '';
/** @type {Map<string, { licenses: string[], advisories: number, source: string } | null>} */
const details = new Map();

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'deps.dev took too long to answer';
    default:
      return err?.code
        ? `Could not reach deps.dev (${err.code})`
        : 'Could not read deps.dev’s answer';
  }
}

function age(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (days < 1) return 'today';
  if (days < 60) return `${days} d ago`;
  if (days < 730) return `${Math.round(days / 30.4)} mo ago`;
  return `${Math.round(days / 365.25)} y ago`;
}

/** The newest of the given versions: highest release number, then latest date, then name. */
function newest(versions) {
  const nums = (v) => (/^\d+(\.\d+)*/u.exec(v)?.[0] ?? '0').split('.').map(Number);
  let best = null;
  for (const x of versions) {
    if (!best) {
      best = x;
      continue;
    }
    const a = nums(x.v);
    const b = nums(best.v);
    let diff = 0;
    for (let i = 0; i < Math.max(a.length, b.length) && !diff; i++)
      diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff > 0 || (!diff && (x.t > best.t || (x.t === best.t && x.v > best.v)))) best = x;
  }
  return best;
}

async function loadOne(coord, withPre) {
  const item = { coord, versions: [], latest: null, error: '' };
  try {
    const res = await dash.fetch(API + encodeURIComponent(coord), { cache: 3600 });
    if (!res.ok) {
      item.error = res.status === 404 ? 'Not on Maven Central' : `deps.dev answered ${res.status}`;
      return item;
    }
    /** @type {{ versions?: { versionKey: { version: string }, publishedAt?: string, isDefault?: boolean }[] }} */
    const body = await res.json();
    const all = (body.versions ?? [])
      .map((x) => ({
        v: String(x.versionKey?.version ?? ''),
        t: Date.parse(x.publishedAt ?? ''),
        d: x.isDefault === true,
      }))
      .filter((x) => x.v && Number.isFinite(x.t));
    const def = all.find((x) => x.d);
    item.versions = all
      .filter((x) => withPre || !PRE.test(x.v))
      .map(({ v, t }) => ({ v, t }))
      .sort((a, b) => a.t - b.t);
    item.latest =
      def && (withPre || !PRE.test(def.v)) ? { v: def.v, t: def.t } : newest(item.versions);
  } catch (err) {
    item.error = failure(err);
  }
  return item;
}

function drawRows() {
  const yearAgo = Date.now() - 365 * DAY;
  document.getElementById('rows').replaceChildren(
    ...items.map((item) => {
      const [group, artifact] = item.coord.split(':');
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row';
      b.setAttribute('aria-pressed', String(item.coord === picked));
      b.title = item.coord;
      const name = document.createElement('span');
      name.className = 'name';
      const small = document.createElement('small');
      small.textContent = ` ${group}`;
      name.append(artifact, small);
      const ver = document.createElement('span');
      ver.className = 'ver';
      ver.textContent = item.latest?.v ?? item.error;
      const when = document.createElement('span');
      when.className = 'age';
      when.textContent = item.latest ? age(item.latest.t) : '';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = item.error ? '' : String(item.versions.filter((x) => x.t >= yearAgo).length);
      b.append(name, ver, when, n);
      b.addEventListener('click', () => {
        picked = item.coord;
        drawRows();
        void drawDetail();
      });
      li.append(b);
      return li;
    }),
  );
}

function drawChart(item) {
  const chart = document.getElementById('chart');
  chart.replaceChildren();
  const now = new Date();
  const buckets = [];
  for (let i = 23; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    buckets.push({ key: `${d.getUTCFullYear()}-${d.getUTCMonth()}`, at: d.getTime(), n: 0 });
  }
  for (const x of item?.versions ?? []) {
    const d = new Date(x.t);
    const b = buckets.find((k) => k.key === `${d.getUTCFullYear()}-${d.getUTCMonth()}`);
    if (b) b.n++;
  }
  const high = Math.max(...buckets.map((b) => b.n), 1);
  const width = 240 / buckets.length;
  for (const [i, b] of buckets.entries()) {
    if (!b.n) continue;
    const h = (b.n / high) * 56;
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('class', i === buckets.length - 1 ? 'bar now' : 'bar');
    rect.setAttribute('x', (i * width + 1).toFixed(2));
    rect.setAttribute('y', (60 - h).toFixed(2));
    rect.setAttribute('width', (width - 2).toFixed(2));
    rect.setAttribute('height', h.toFixed(2));
    chart.append(rect);
  }
  document.getElementById('from').textContent = month.format(buckets[0].at);
  const total = buckets.reduce((a, b) => a + b.n, 0);
  chart.setAttribute(
    'aria-label',
    `Releases per month since ${month.format(buckets[0].at)}: ${total} in all, at most ${high} in a month`,
  );
}

async function detailOf(item) {
  const key = `${item.coord}@${item.latest?.v}`;
  if (details.has(key)) return details.get(key);
  let found = null;
  try {
    const res = await dash.fetch(
      `${API}${encodeURIComponent(item.coord)}/versions/${encodeURIComponent(item.latest.v)}`,
      { cache: 3600 },
    );
    if (res.ok) {
      /** @type {{ licenses?: string[], advisoryKeys?: { id: string }[], links?: { label: string, url: string }[] }} */
      const body = await res.json();
      const source = (body.links ?? []).find((l) => l.label === 'SOURCE_REPO')?.url ?? '';
      found = {
        licenses: (body.licenses ?? []).map(String),
        advisories: (body.advisoryKeys ?? []).length,
        source: /^https:\/\//u.test(source) ? source : '',
      };
    }
  } catch {
    found = null;
  }
  details.set(key, found);
  return found;
}

async function drawDetail() {
  const item = items.find((x) => x.coord === picked);
  document.getElementById('pick').textContent = item ? item.coord : 'Pick an artifact';
  drawChart(item);
  const recent = (item?.versions ?? []).slice(-10).reverse();
  document.getElementById('recent').replaceChildren(
    ...recent.map((x, i) => {
      const li = document.createElement('li');
      const v = document.createElement('span');
      v.className = 'v';
      v.textContent = x.v;
      v.title = x.v;
      const d = document.createElement('span');
      d.className = 'd';
      const before = recent[i + 1];
      d.textContent = `${date.format(x.t)}${before ? ` · +${Math.round((x.t - before.t) / DAY)} d` : ''}`;
      li.append(v, d);
      return li;
    }),
  );
  const license = document.getElementById('license');
  const advisories = document.getElementById('advisories');
  const source = document.getElementById('source');
  license.textContent = '';
  advisories.textContent = '';
  advisories.className = 'chip';
  source.hidden = true;
  if (!item?.latest) return;
  const info = await detailOf(item);
  if (picked !== item.coord || !info) return;
  license.textContent = info.licenses.length ? info.licenses.join(', ') : 'License not stated';
  advisories.textContent =
    info.advisories === 0
      ? `No advisories listed for ${item.latest.v}`
      : `${info.advisories} advisor${info.advisories === 1 ? 'y' : 'ies'} for ${item.latest.v}`;
  advisories.className = info.advisories === 0 ? 'chip clean' : 'chip warn';
  source.hidden = !info.source;
  source.dataset.url = info.source;
}

document.getElementById('source').addEventListener('click', (e) => {
  const url = /** @type {HTMLButtonElement} */ (e.currentTarget).dataset.url;
  if (url) void dash.openLink(url);
});

async function load() {
  const coords = (Array.isArray(dash.props.artifacts) ? dash.props.artifacts : [])
    .map((c) => String(c).trim())
    .filter((c) => COORD.test(c));
  const wanted = [...new Set(coords)].slice(0, 10);
  details.clear();
  if (wanted.length === 0) {
    items = [];
    picked = '';
    drawRows();
    await drawDetail();
    note.textContent = 'Add artifacts as group:artifact in the pane settings';
    return;
  }
  const withPre = dash.props.prereleases === true;
  items = await Promise.all(wanted.map((c) => loadOne(c, withPre)));
  if (!items.some((x) => x.coord === picked))
    picked = (items.find((x) => x.latest) ?? items[0]).coord;
  note.textContent = items.every((x) => x.error) ? items[0].error : '';
  drawRows();
  await drawDetail();
}

dash.refresh(21_600, load);
dash.onProps(load);
