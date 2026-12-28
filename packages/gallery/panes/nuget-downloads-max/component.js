// Compares several .NET packages from nuget.org in one search call, and lists the picked package's
// newest versions with dates and downloads from the registration API. Asks every 6 hours.
const ID = /^[a-z0-9_][a-z0-9_.-]{0,99}$/iu;
const HOSTS = ['azuresearch-usnc.nuget.org', 'azuresearch-ussc.nuget.org'];
const REG = 'https://api.nuget.org/v3/registration5-gz-semver2/';
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
const note = document.getElementById('note');

/** @typedef {{ id: string, version: string, totalDownloads: number, vulnerabilities?: unknown[], versions?: { version: string, downloads: number }[] }} Pkg */
/** @type {{ want: string, pkg: Pkg | null }[]} */
let rows = [];
let picked = '';
/** @type {Map<string, any[] | null>} */
const registrations = new Map();

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'NuGet took too long to answer';
    default:
      return err?.code ? `Could not reach NuGet (${err.code})` : 'Could not read NuGet’s answer';
  }
}

async function search(query) {
  let last;
  for (const host of HOSTS) {
    try {
      const res = await dash.fetch(`https://${host}/query?${query}`, { cache: 3600 });
      if (res.ok || res.status < 500) return res;
      last = res;
    } catch (err) {
      if (err?.code === 'RATE_LIMITED' || err?.code === 'QUOTA_EXCEEDED') throw err;
      last = err;
    }
  }
  if (last instanceof Error || !last?.status) throw last;
  return last;
}

/** @returns {Promise<any>} */
async function getJson(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  return res.json();
}

function drawRows() {
  const high = Math.max(...rows.map((r) => r.pkg?.totalDownloads ?? 0), 1);
  document.getElementById('rows').replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row';
      b.setAttribute('aria-pressed', String(r.want === picked));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = r.pkg?.id ?? r.want;
      const vulns = r.pkg?.vulnerabilities?.length ?? 0;
      if (vulns) {
        const v = document.createElement('span');
        v.className = 'vuln';
        v.textContent = `${vulns} vuln.`;
        v.title = `${vulns} known vulnerabilit${vulns === 1 ? 'y' : 'ies'} in the latest version`;
        name.append(v);
      }
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.max(((r.pkg?.totalDownloads ?? 0) / high) * 100, 0.5).toFixed(1)}%`;
      track.append(fill);
      const total = document.createElement('span');
      total.className = 'num';
      total.textContent = r.pkg ? compact.format(r.pkg.totalDownloads) : '–';
      total.title = r.pkg ? full.format(r.pkg.totalDownloads) : '';
      const version = document.createElement('span');
      version.className = r.pkg ? '' : 'muted';
      version.textContent = r.pkg ? r.pkg.version : 'not found';
      const count = document.createElement('span');
      count.className = 'num muted';
      count.textContent = r.pkg ? String(r.pkg.versions?.length ?? 0) : '';
      count.title = 'Versions';
      b.append(name, track, total, version, count);
      b.addEventListener('click', () => {
        picked = r.want;
        drawRows();
        void drawVersions();
      });
      li.append(b);
      return li;
    }),
  );
}

/** The newest catalog entries of a package: its last registration page, and the one before if needed. */
async function registration(id, withPre) {
  const key = `${id}|${withPre}`;
  if (registrations.has(key)) return registrations.get(key);
  const index = await getJson(`${REG}${encodeURIComponent(id.toLowerCase())}/index.json`);
  const pages = Array.isArray(index.items) ? index.items : [];
  const entries = [];
  for (const page of pages.slice(-2).reverse()) {
    let items = page.items;
    if (!Array.isArray(items)) {
      const url = String(page['@id'] ?? '');
      if (!url.startsWith(REG) || url.includes('#')) continue;
      items = (await getJson(url)).items ?? [];
    }
    entries.unshift(...items.map((i) => i.catalogEntry).filter(Boolean));
    if (entries.filter((e) => withPre || !String(e.version).includes('-')).length >= 8) break;
  }
  registrations.set(key, entries);
  return entries;
}

function tag(text, kind, title) {
  const t = document.createElement('span');
  t.className = `tag ${kind}`;
  t.textContent = text;
  if (title) t.title = title;
  return t;
}

async function drawVersions() {
  const row = rows.find((r) => r.want === picked);
  const list = document.getElementById('versions');
  document.getElementById('pick').textContent = row?.pkg
    ? `${row.pkg.id} · newest versions`
    : 'Pick a package';
  if (!row?.pkg) return list.replaceChildren();
  const pkg = row.pkg;
  const withPre = dash.props.prereleases === true;
  let entries;
  try {
    entries = await registration(pkg.id, withPre);
  } catch (err) {
    list.replaceChildren();
    note.textContent = err.status ? `NuGet answered ${err.status} for the versions` : failure(err);
    return;
  }
  if (picked !== row.want) return;
  const downloads = new Map(
    (pkg.versions ?? []).map((v) => [v.version.toLowerCase(), v.downloads]),
  );
  const shown = entries
    .filter((e) => withPre || !String(e.version).includes('-'))
    .sort((a, b) => String(b.published).localeCompare(String(a.published)))
    .slice(0, 15);
  const high = Math.max(
    ...shown.map((e) => downloads.get(String(e.version).toLowerCase()) ?? 0),
    1,
  );
  list.replaceChildren(
    ...shown.map((e) => {
      const li = document.createElement('li');
      li.className = 'version';
      const v = document.createElement('span');
      v.className = 'v';
      v.textContent = String(e.version);
      if (String(e.version).toLowerCase() === pkg.version.toLowerCase())
        v.append(tag('latest', 'latest'));
      if (e.listed === false) v.append(tag('unlisted', ''));
      if (e.deprecation)
        v.append(
          tag('deprecated', 'bad', String(e.deprecation.message ?? e.deprecation.reasons ?? '')),
        );
      if (Array.isArray(e.vulnerabilities) && e.vulnerabilities.length)
        v.append(tag(`${e.vulnerabilities.length} vuln.`, 'bad'));
      const published = Date.parse(e.published);
      const d = document.createElement('span');
      d.className = 'd';
      d.textContent =
        Number.isFinite(published) && new Date(published).getUTCFullYear() > 1900
          ? date.format(published)
          : '';
      const n = downloads.get(String(e.version).toLowerCase());
      const dl = document.createElement('span');
      dl.className = 'dl';
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.max(((n ?? 0) / high) * 100, 0.5).toFixed(1)}%`;
      track.append(fill);
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = n === undefined ? '–' : compact.format(n);
      num.title = n === undefined ? '' : full.format(n);
      dl.append(track, num);
      li.append(v, d, dl);
      return li;
    }),
  );
}

async function load() {
  const ids = (Array.isArray(dash.props.packages) ? dash.props.packages : [])
    .map((p) => String(p).trim())
    .filter((p) => ID.test(p));
  const wanted = [...new Map(ids.map((p) => [p.toLowerCase(), p])).values()].slice(0, 10);
  registrations.clear();
  note.textContent = '';
  if (wanted.length === 0) {
    rows = [];
    picked = '';
    drawRows();
    await drawVersions();
    note.textContent = 'Add NuGet package IDs in the pane settings';
    return;
  }
  const withPre = dash.props.prereleases === true;
  try {
    const q = wanted.map((p) => `packageid:${encodeURIComponent(p)}`).join('%20');
    const res = await search(`q=${q}&prerelease=${withPre}&semVerLevel=2.0.0&take=20`);
    if (!res.ok) {
      note.textContent = `NuGet answered ${res.status}`;
      return;
    }
    /** @type {{ data?: Pkg[] }} */
    const body = await res.json();
    const found = new Map((body.data ?? []).map((p) => [p.id.toLowerCase(), p]));
    rows = wanted.map((want) => ({ want, pkg: found.get(want.toLowerCase()) ?? null }));
    if (!rows.some((r) => r.want === picked)) picked = (rows.find((r) => r.pkg) ?? rows[0]).want;
    drawRows();
    await drawVersions();
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
