// A game release radar from RAWG with your own API key: upcoming games grouped by month and the
// last 30 days' releases with ratings (two calls every 6 hours, cached for an hour), a detail
// panel (one cached call per game you open) and a watchlist with countdowns in dash.storage.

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
const API = 'https://api.rawg.io/api';
const PLATFORMS = { PC: 1, PlayStation: 2, Xbox: 3, iOS: 4, Nintendo: 7, Android: 8 };
const SHORT = {
  PC: 'PC',
  PlayStation: 'PS',
  Xbox: 'Xbox',
  Nintendo: 'Switch',
  iOS: 'iOS',
  Android: 'Android',
};
const MAX_WATCH = 30;
let view = 'soon';
/** @type {Record<string, any[]>} */
const lists = { soon: [], out: [] };
/** @type {any[]} */
let watch = [];
let picked = null;
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function ymd(d) {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dateOf(released) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/u.exec(String(released ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function countdown(released) {
  const d = dateOf(released);
  if (!d) return 'Date to be announced';
  const days = Math.round((d.getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const label = d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  if (days > 1) return `${label} · in ${String(days)} days`;
  if (days === 1) return `${label} · tomorrow`;
  if (days === 0) return `${label} · out today`;
  return `${label} · out ${String(-days)} days ago`;
}

function platforms(game) {
  return (game.parent_platforms ?? [])
    .map((p) => String(p?.platform?.name ?? ''))
    .map((n) => SHORT[n] ?? n)
    .filter(Boolean)
    .join(' · ');
}

function slim(g) {
  return {
    id: Number(g.id),
    slug: String(g.slug ?? g.id ?? ''),
    name: String(g.name ?? 'Untitled'),
    released: String(g.released ?? ''),
    image: String(g.background_image ?? ''),
    platforms: platforms(g),
  };
}

async function api(path) {
  const res = await dash.fetch(
    `${API}${path}${path.includes('?') ? '&' : '?'}key={{secrets.RAWG_KEY}}`,
    {
      cache: 3600,
    },
  );
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function failText(err) {
  if (err?.status === 401 || err?.status === 403)
    return `RAWG answered ${String(err.status)} — check the API key in the pane's settings.`;
  if (err?.status) return `RAWG answered ${String(err.status)} — trying again later.`;
  if (err?.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your RAWG API key in the pane settings.';
  return `Could not reach RAWG (${String(err?.code ?? 'error')}).`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function isWatched(id) {
  return watch.some((w) => w.id === id);
}

function gameRow(g) {
  const li = el('li');
  const b = el('button', 'game');
  b.type = 'button';
  b.setAttribute('aria-pressed', String(picked?.id === g.id));
  const img = el('span', 'thumb');
  if (String(g.background_image ?? g.image ?? '').startsWith('https://'))
    img.style.backgroundImage = `url("${String(g.background_image ?? g.image).replace(/["\\]/gu, '')}")`;
  const name = el('span', 'name', String(g.name ?? 'Untitled'));
  const d = dateOf(g.released);
  let sub;
  if (view === 'watch') sub = countdown(g.released);
  else {
    const date = d
      ? d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
      : 'TBA';
    const score = view === 'out' && Number(g.rating) > 0 ? `★ ${Number(g.rating).toFixed(1)}` : '';
    const meta = Number(g.metacritic) > 0 ? `MC ${String(g.metacritic)}` : '';
    sub = [date, typeof g.platforms === 'string' ? g.platforms : platforms(g), score, meta]
      .filter(Boolean)
      .join(' · ');
  }
  b.append(img, name, el('span', 'sub', sub));
  if (isWatched(Number(g.id))) b.append(el('span', 'star', '★'));
  b.addEventListener('click', () => void openGame(g));
  li.append(b);
  return li;
}

function render() {
  for (const b of document.querySelectorAll('[data-view]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  $('watch-tab').textContent = `Watchlist · ${String(watch.length)}`;
  $('window').hidden = view !== 'soon';
  $('note').textContent =
    view === 'soon'
      ? 'Most followed first, grouped by month'
      : view === 'out'
        ? 'Released in the last 30 days, most followed first'
        : 'Your watchlist, soonest first';
  const items =
    view === 'watch'
      ? [...watch].sort((a, b) =>
          String(a.released || '9999').localeCompare(String(b.released || '9999')),
        )
      : lists[view];
  if (items.length === 0) {
    $('list').replaceChildren(
      el(
        'li',
        'empty',
        view === 'watch' ? 'Open a game and press Watch to keep it here.' : 'No games found.',
      ),
    );
    return;
  }
  if (view !== 'soon') {
    $('list').replaceChildren(...items.map(gameRow));
    return;
  }
  const out = [];
  let month = '';
  for (const g of items) {
    const d = dateOf(g.released);
    const m = d
      ? d.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : 'Date to be announced';
    if (m !== month) {
      month = m;
      out.push(el('li', 'month', m));
    }
    out.push(gameRow(g));
  }
  $('list').replaceChildren(...out);
}

async function openGame(g) {
  picked = slim(g);
  render();
  const img = picked.image.startsWith('https://') ? picked.image : '';
  $('d-img').style.backgroundImage = img ? `url("${img.replace(/["\\]/gu, '')}")` : '';
  $('d-name').textContent = picked.name;
  $('d-when').textContent = countdown(picked.released);
  $('d-facts').replaceChildren();
  $('d-desc').textContent = 'Loading…';
  $('d-watch').hidden = false;
  watchButton();
  $('d-link').hidden = false;
  $('d-link').href = `https://rawg.io/games/${encodeURIComponent(picked.slug)}`;
  try {
    const full = await api(`/games/${String(picked.id)}`);
    if (picked?.id !== Number(full?.id)) return;
    const names = (list) =>
      (Array.isArray(list) ? list : [])
        .map((x) => String(x?.name ?? ''))
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');
    const facts = [
      ['Platforms', platforms(full)],
      ['Genres', names(full.genres)],
      ['Studio', names(full.developers)],
      ['Publisher', names(full.publishers)],
      [
        'Rating',
        Number(full.rating) > 0
          ? `${Number(full.rating).toFixed(2)} / 5 (${String(full.ratings_count ?? 0)})`
          : '',
      ],
      ['Metacritic', Number(full.metacritic) > 0 ? String(full.metacritic) : ''],
      ['Age rating', String(full.esrb_rating?.name ?? '')],
    ].filter(([, v]) => v);
    $('d-facts').replaceChildren(...facts.flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
    const text = String(full.description_raw ?? '')
      .replace(/\s+/gu, ' ')
      .trim();
    $('d-desc').textContent = text
      ? text.length > 700
        ? `${text.slice(0, 700)}…`
        : text
      : 'No description yet.';
  } catch (err) {
    $('d-desc').textContent = failText(err);
  }
}

function watchButton() {
  const on = Boolean(picked) && isWatched(picked.id);
  $('d-watch').setAttribute('aria-pressed', String(on));
  $('d-watch').textContent = on ? '★ Watching' : '☆ Watch';
}

async function toggleWatch() {
  if (!picked) return;
  if (isWatched(picked.id)) watch = watch.filter((w) => w.id !== picked.id);
  else if (watch.length >= MAX_WATCH)
    return say(`The watchlist holds up to ${String(MAX_WATCH)} games.`);
  else watch = [...watch, picked];
  watchButton();
  render();
  await dash.storage
    .set('watch', watch)
    .catch((err) => say(`Not saved (${String(err?.code ?? 'error')}).`));
}

async function load() {
  const mine = ++loadId;
  const platform = PLATFORMS[String($('platform').value)];
  const now = new Date();
  const ahead = Number($('window').value) || 90;
  const base = `ordering=-added&page_size=40${platform ? `&parent_platforms=${String(platform)}` : ''}`;
  try {
    const soon = await api(
      `/games?dates=${ymd(now)},${ymd(new Date(now.getTime() + ahead * 864e5))}&${base}`,
    );
    const out = await api(
      `/games?dates=${ymd(new Date(now.getTime() - 30 * 864e5))},${ymd(now)}&${base}`,
    );
    if (mine !== loadId) return;
    lists.soon = (Array.isArray(soon?.results) ? soon.results : [])
      .filter((g) => g && !g.tba)
      .sort((a, b) => String(a.released).localeCompare(String(b.released)));
    lists.out = Array.isArray(out?.results) ? out.results.filter(Boolean) : [];
    // Keep watched games' dates current when they show up in a list.
    const seen = new Map([...lists.soon, ...lists.out].map((g) => [Number(g.id), g]));
    let changed = false;
    watch = watch.map((w) => {
      const g = seen.get(w.id);
      if (g && String(g.released ?? '') !== w.released) {
        changed = true;
        return slim(g);
      }
      return w;
    });
    if (changed) await dash.storage.set('watch', watch).catch(() => undefined);
    say('');
    render();
    if (!picked && lists[view === 'out' ? 'out' : 'soon'][0])
      void openGame(lists[view === 'out' ? 'out' : 'soon'][0]);
  } catch (err) {
    if (mine === loadId) say(failText(err));
  }
}

$('platform').replaceChildren(
  ...['All platforms', ...Object.keys(PLATFORMS)].map((n) => {
    const o = el('option', '', n);
    o.value = n;
    return o;
  }),
);
$('platform').value = String(dash.props.platform ?? 'All platforms');
$('platform').addEventListener('change', () => void load());
$('window').addEventListener('change', () => void load());
$('d-watch').addEventListener('click', () => void toggleWatch());
for (const b of document.querySelectorAll('[data-view]'))
  b.addEventListener('click', () => {
    view = String(b.getAttribute('data-view'));
    render();
  });
dash.onProps(() => {
  $('platform').value = String(dash.props.platform ?? 'All platforms');
  void load();
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('watch');
    if (Array.isArray(saved))
      watch = saved.filter((w) => w && Number.isFinite(w.id)).slice(0, MAX_WATCH);
  } catch {
    // empty watchlist
  }
  render();
  dash.refresh(6 * 3600, load);
}

void start();
