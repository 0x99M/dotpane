// Every 30 minutes: the collection size, Discogs's value estimate, the latest wants and a random
// record. It also reads the whole collection, 5 pages of 100 per run, and keeps the counts by
// genre, decade and format in dash.storage; the count starts again once a week.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.discogs.com';
const HEADERS = { authorization: 'Discogs token={{secrets.DISCOGS_TOKEN}}' };
const PAGES_PER_RUN = 5;
const WEEK = 7 * 86400000;
const fmt = new Intl.NumberFormat('en');
let user = '';
let total = 0;
let tab = '';
/** A finished count and one being built: { page, pages, read, genres, decades, formats, at } */
let shown = null;
let build = null;

const clean = (name) => String(name ?? '').replace(/ \(\d+\)$/u, '');

function artists(list) {
  return (Array.isArray(list) ? list : [])
    .map((a) => `${clean(a?.anv || a?.name)}${a?.join ? ` ${a.join}` : ''}`)
    .join(' ')
    .replace(/\s+,/gu, ',')
    .trim();
}

function problem(status) {
  if (status === 401) return 'Discogs answered 401 — check the token.';
  if (status === 429) return 'Discogs asked us to slow down. Trying again later.';
  return `Discogs answered ${String(status)} — trying again later.`;
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function whoAmI() {
  if (user) return;
  try {
    const saved = await dash.storage.get('user');
    if (typeof saved === 'string' && saved) {
      user = saved;
      return;
    }
  } catch {
    // ask Discogs instead
  }
  const me = await get('/oauth/identity');
  user = String(me?.username ?? '');
  if (!user) throw Object.assign(new Error('status'), { status: 404 });
  await dash.storage.set('user', user).catch(() => undefined);
}

const userPath = () => `/users/${encodeURIComponent(user)}`;

async function pick() {
  if (total === 0) return;
  const page = 1 + Math.floor(Math.random() * total);
  const body = await get(
    `${userPath()}/collection/folders/0/releases?per_page=1&page=${String(page)}`,
  );
  const info = body?.releases?.[0]?.basic_information;
  if (!info) return;
  $('title').textContent = String(info.title ?? 'Untitled');
  $('artist').textContent = [artists(info.artists), Number(info.year) > 0 ? info.year : '']
    .filter(Boolean)
    .join(' · ');
  const cover = String(info.cover_image || info.thumb || '');
  $('cover').hidden = !cover.startsWith('https://');
  if (cover.startsWith('https://')) $('cover').src = cover;
  $('cover').alt = `Cover of ${String(info.title ?? 'the record')}`;
}

function tally(into, releases) {
  for (const r of releases) {
    const info = r?.basic_information;
    if (!info) continue;
    for (const g of new Set(Array.isArray(info.genres) ? info.genres : []))
      into.genres[g] = (into.genres[g] ?? 0) + 1;
    const year = Number(info.year);
    const decade = year > 1000 ? `${String(Math.floor(year / 10) * 10)}s` : 'Unknown';
    into.decades[decade] = (into.decades[decade] ?? 0) + 1;
    const format = clean(info.formats?.[0]?.name) || 'Other';
    into.formats[format] = (into.formats[format] ?? 0) + 1;
    into.read += 1;
  }
}

/** Reads the next few pages of the collection into the count being built. */
async function syncStep() {
  if (!build && shown && Date.now() - shown.at < WEEK) return;
  build ??= { page: 1, pages: 1, read: 0, genres: {}, decades: {}, formats: {}, at: 0 };
  for (let i = 0; i < PAGES_PER_RUN && build.page <= build.pages; i++) {
    const body = await get(
      `${userPath()}/collection/folders/0/releases?per_page=100&page=${String(build.page)}&sort=added&sort_order=desc`,
    );
    build.pages = Math.max(1, Number(body?.pagination?.pages) || 1);
    tally(build, Array.isArray(body?.releases) ? body.releases : []);
    build.page += 1;
  }
  if (build.page > build.pages) {
    shown = { ...build, at: Date.now() };
    build = null;
  }
  await dash.storage.set('count', { shown, build }).catch(() => undefined);
}

function renderChart() {
  const name = tab || String(dash.props.chart ?? 'Genre');
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === name));
  const data = shown ?? build;
  const key = name === 'Decade' ? 'decades' : name === 'Format' ? 'formats' : 'genres';
  let rows = Object.entries(data?.[key] ?? {});
  rows =
    key === 'decades'
      ? rows.sort((a, b) => a[0].localeCompare(b[0]))
      : rows.sort((a, b) => b[1] - a[1]).slice(0, 8);
  const top = Math.max(1, ...rows.map(([, n]) => n));
  const best = rows.reduce((a, b) => (b[1] > (a?.[1] ?? -1) ? b : a), null);
  $('bars').setAttribute('aria-label', `Records by ${name.toLowerCase()}`);
  $('bars').replaceChildren(
    ...rows.map(([label, n]) => {
      const li = document.createElement('li');
      const l = document.createElement('span');
      l.className = 'name';
      l.textContent = label;
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = `${String(Math.max(2, Math.round((n / top) * 100)))}%`;
      if (best && label === best[0]) fill.className = 'top';
      bar.append(fill);
      const v = document.createElement('span');
      v.className = 'num';
      v.textContent = fmt.format(n);
      li.append(l, bar, v);
      return li;
    }),
  );
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Counting your records…';
    $('bars').append(li);
  }
  $('counted').textContent = build
    ? `Counting · ${fmt.format(build.read)} of ${fmt.format(total)} read`
    : shown
      ? `Counted ${new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(shown.at)}`
      : '';
}

function renderWants(body) {
  $('wanted').textContent = fmt.format(Number(body?.pagination?.items) || 0);
  const wants = Array.isArray(body?.wants) ? body.wants.slice(0, 5) : [];
  $('wants').replaceChildren(
    ...wants.map((w) => {
      const info = w?.basic_information ?? {};
      const li = document.createElement('li');
      const t = document.createElement('span');
      t.className = 'title';
      t.textContent = String(info.title ?? 'Untitled');
      const a = document.createElement('span');
      a.className = 'small';
      a.textContent = [artists(info.artists), Number(info.year) > 0 ? info.year : '']
        .filter(Boolean)
        .join(' · ');
      li.append(t, a);
      return li;
    }),
  );
  if (wants.length === 0) {
    const li = document.createElement('li');
    li.className = 'small';
    li.textContent = 'Nothing on your wantlist.';
    $('wants').append(li);
  }
}

async function load() {
  try {
    await whoAmI();
    $('user').textContent = `${user} · Discogs`;
    const [folders, value, wants] = await Promise.all([
      get(`${userPath()}/collection/folders`),
      get(`${userPath()}/collection/value`).catch(() => null),
      get(`${userPath()}/wants?per_page=5&sort=added&sort_order=desc`),
    ]);
    total = Number((folders?.folders ?? []).find((f) => f?.id === 0)?.count) || 0;
    $('records').textContent = fmt.format(total);
    $('median').textContent = value?.median ? String(value.median) : '–';
    $('range').textContent =
      value?.minimum && value?.maximum ? `${String(value.minimum)} – ${String(value.maximum)}` : '';
    renderWants(wants);
    say(total === 0 ? 'Your collection is empty. Add records on Discogs.' : '');
    await pick();
    if (total > 0) await syncStep();
    renderChart();
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    // Another token now: find out whose it is, and count again, on the next run.
    if (err?.status === 403 || err?.status === 404) {
      user = '';
      shown = null;
      build = null;
      await dash.storage.remove('user').catch(() => undefined);
    }
    say(
      err?.status
        ? problem(err.status)
        : `Could not reach Discogs (${String(err?.code ?? 'error')}).`,
    );
    renderChart();
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('count');
    if (saved && typeof saved === 'object') {
      shown = saved.shown ?? null;
      build = saved.build ?? null;
    }
  } catch {
    // count from the start
  }
  dash.refresh(1800, load);
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    renderChart();
  });
$('again').addEventListener('click', () => {
  pick().catch((err) => say(err?.status ? problem(err.status) : 'Could not reach Discogs.'));
});
dash.onProps(() => {
  tab = '';
  renderChart();
});
void start();
