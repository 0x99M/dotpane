// App Store charts from Apple's keyless iTunes feed: the top 50 free, paid or grossing iPhone
// apps in a country, overall or by category, checked hourly (cached for an hour). Each day's
// order is kept in dash.storage so every app shows its move since yesterday.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const FEEDS = {
  free: 'topfreeapplications',
  paid: 'toppaidapplications',
  grossing: 'topgrossingapplications',
};
const GENRES = {
  Books: 6018,
  Business: 6000,
  'Developer Tools': 6026,
  Education: 6017,
  Entertainment: 6016,
  Finance: 6015,
  'Food & Drink': 6023,
  Games: 6014,
  'Graphics & Design': 6027,
  'Health & Fitness': 6013,
  Lifestyle: 6012,
  'Magazines & Newspapers': 6021,
  Medical: 6020,
  Music: 6011,
  Navigation: 6010,
  News: 6009,
  'Photo & Video': 6008,
  Productivity: 6007,
  Reference: 6006,
  Shopping: 6024,
  'Social Networking': 6005,
  Sports: 6004,
  Travel: 6003,
  Utilities: 6002,
  Weather: 6001,
};
const MAX_SNAPS = 40;
let chart = 'free';
let apps = [];
let moves = new Map();
let picked = '';
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function country() {
  return String(dash.props.country ?? 'us')
    .trim()
    .toLowerCase();
}

function app(e) {
  const links = [].concat(e?.link ?? []);
  const page = links.find((l) => l?.attributes?.rel === 'alternate') ?? links[0];
  const images = [].concat(e?.['im:image'] ?? []);
  return {
    id: String(e?.id?.attributes?.['im:id'] ?? e?.['im:name']?.label ?? ''),
    name: String(e?.['im:name']?.label ?? 'Untitled'),
    by: String(e?.['im:artist']?.label ?? ''),
    category: String(e?.category?.attributes?.label ?? ''),
    price: String(e?.['im:price']?.label ?? ''),
    free: Number(e?.['im:price']?.attributes?.amount) === 0,
    icon: String(images.at(-1)?.label ?? ''),
    url: String(page?.attributes?.href ?? ''),
    released: String(e?.['im:releaseDate']?.attributes?.label ?? ''),
    summary: String(e?.summary?.label ?? ''),
    rights: String(e?.rights?.label ?? ''),
  };
}

/** Keeps today's order per chart and returns yesterday's (or the last earlier day's). */
async function snapshot(key, ids) {
  /** @type {any} */
  let snaps = {};
  try {
    snaps = (await dash.storage.get('snaps')) ?? {};
  } catch {
    snaps = {};
  }
  if (typeof snaps !== 'object' || Array.isArray(snaps)) snaps = {};
  const day = today();
  const old = snaps[key];
  const same = old?.day === day;
  const prev = same
    ? Array.isArray(old.prev)
      ? old.prev
      : null
    : Array.isArray(old?.ids)
      ? old.ids
      : null;
  snaps[key] = same ? { ...old, ids } : { day, ids, prev };
  const keep = Object.keys(snaps)
    .sort((a, b) => String(snaps[b]?.day).localeCompare(String(snaps[a]?.day)))
    .slice(0, MAX_SNAPS);
  const trimmed = Object.fromEntries(keep.map((k) => [k, snaps[k]]));
  await dash.storage.set('snaps', trimmed).catch(() => undefined);
  return prev;
}

function moveText(m) {
  if (m === null) return { text: '', cls: '' };
  if (m === 'new') return { text: 'New', cls: 'new' };
  if (m > 0) return { text: `▲${String(m)}`, cls: 'up' };
  if (m < 0) return { text: `▼${String(-m)}`, cls: 'down' };
  return { text: '–', cls: 'same' };
}

function renderList() {
  $('list').replaceChildren(
    ...apps.map((a, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(a.id === picked));
      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = String(i + 1);
      const icon = document.createElement('img');
      icon.className = 'icon';
      icon.alt = '';
      if (a.icon.startsWith('https://')) icon.src = a.icon;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = a.name;
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = [a.by, a.free ? '' : a.price].filter(Boolean).join(' · ');
      const m = moveText(moves.has(a.id) ? moves.get(a.id) : null);
      const move = document.createElement('span');
      move.className = `move ${m.cls}`;
      move.textContent = m.text;
      b.append(rank, icon, name, sub, move);
      b.addEventListener('click', () => {
        picked = a.id;
        renderList();
        renderDetail();
      });
      li.append(b);
      return li;
    }),
  );
}

function renderDetail() {
  const i = apps.findIndex((a) => a.id === picked);
  const a = apps[i];
  if (!a) return;
  $('d-icon').hidden = !a.icon.startsWith('https://');
  if (a.icon.startsWith('https://')) $('d-icon').src = a.icon;
  $('d-name').textContent = a.name;
  $('d-by').textContent = a.by;
  const m = moves.has(a.id) ? moves.get(a.id) : null;
  const facts = [
    [
      'Rank',
      `#${String(i + 1)}${m === 'new' ? ' · new today' : typeof m === 'number' && m !== 0 ? ` · ${m > 0 ? 'up' : 'down'} ${String(Math.abs(m))}` : ''}`,
    ],
    ['Category', a.category],
    ['Price', a.free ? 'Free' : a.price],
    ['Released', a.released],
    ['Rights', a.rights],
  ].filter(([, v]) => v);
  $('d-facts').replaceChildren(
    ...facts.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
  const text = a.summary.replace(/\s+/gu, ' ').trim();
  $('d-summary').textContent = text.length > 600 ? `${text.slice(0, 600)}…` : text;
  $('d-link').hidden = !a.url.startsWith('https://');
  if (a.url.startsWith('https://')) $('d-link').href = a.url;
}

function renderMovers() {
  const fresh = apps.filter((a) => moves.get(a.id) === 'new');
  let best = null;
  for (const a of apps) {
    const m = moves.get(a.id);
    if (typeof m === 'number' && m > 0 && (!best || m > best.m)) best = { a, m };
  }
  const parts = [];
  if (fresh.length) parts.push(`${String(fresh.length)} new in the top 50`);
  if (best) parts.push(`biggest climb: ${best.a.name} (▲${String(best.m)})`);
  $('movers').textContent = parts.length
    ? parts.join(' · ')
    : moves.size
      ? 'No changes since yesterday.'
      : 'Moves appear from tomorrow, once the pane has seen this chart for a day.';
}

async function load() {
  const mine = ++loadId;
  const cc = country();
  const cat = String($('category').value || 'All apps');
  const genre = GENRES[cat];
  $('country').textContent = cc.toUpperCase();
  for (const b of document.querySelectorAll('[data-chart]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-chart') === chart));
  if (!/^[a-z]{2}$/u.test(cc)) return say('Set a two-letter country code, such as us or gb.');
  const url = `https://itunes.apple.com/${cc}/rss/${FEEDS[chart]}/limit=50${genre ? `/genre=${String(genre)}` : ''}/json`;
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    if (mine !== loadId) return;
    if (!res.ok)
      return say(
        res.status === 400
          ? `The App Store has no charts for “${cc}”.`
          : `Apple answered ${String(res.status)} — trying again later.`,
      );
    /** @type {any} */
    const data = await res.json();
    if (mine !== loadId) return;
    apps = [].concat(data?.feed?.entry ?? []).map(app);
    if (apps.length === 0) {
      $('list').replaceChildren();
      return say('This chart is empty right now.');
    }
    const ids = apps.map((a) => a.id);
    const prev = await snapshot(`${cc}/${chart}/${String(genre ?? 'all')}`, ids);
    moves = new Map();
    if (prev)
      ids.forEach((id, i) => {
        const before = prev.indexOf(id);
        moves.set(id, before < 0 ? 'new' : before - i);
      });
    if (!ids.includes(picked)) picked = ids[0];
    renderList();
    renderDetail();
    renderMovers();
    const at = Date.parse(String(data?.feed?.updated?.label ?? ''));
    $('updated').textContent = Number.isFinite(at)
      ? `Updated ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : '';
    say('');
  } catch (err) {
    if (mine === loadId) say(`Could not reach Apple (${String(err?.code ?? 'error')}).`);
  }
}

$('category').replaceChildren(
  ...['All apps', ...Object.keys(GENRES)].map((name) => {
    const o = document.createElement('option');
    o.value = name;
    o.textContent = name;
    return o;
  }),
);
$('category').value = String(dash.props.category ?? 'All apps');
$('category').addEventListener('change', () => void load());
for (const b of document.querySelectorAll('[data-chart]'))
  b.addEventListener('click', () => {
    chart = String(b.getAttribute('data-chart'));
    void load();
  });
dash.onProps(() => {
  $('category').value = String(dash.props.category ?? 'All apps');
  void load();
});
dash.refresh(3600, load);
