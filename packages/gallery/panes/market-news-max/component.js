// A news desk on Finnhub: market headlines for a category every 10 minutes (cached 5 minutes)
// and the watchlist's company news for the last 3 days every 30 minutes, merged without
// duplicates, with keyword and source filters, summaries and read marks kept in dash.storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://finnhub.io/api/v1';
const HEADERS = { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' };
const CATS = ['general', 'forex', 'crypto', 'merger'];
const KEEP_READ = 300;
const WATCH_EVERY = 29 * 60_000;
let symbols = [];
let tab = 'Market';
let category = 'general';
/** @type {Record<string, any[]>} */
const market = {};
let watch = [];
let watchedAt = 0;
let watchKey = '';
/** @type {Set<string>} */
let read = new Set();
const open = new Set();
let query = '';
let source = '';
let unreadOnly = false;
let saveTimer = 0;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const keyOf = (n) => String(n.id ?? n.url ?? n.headline);

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  return `${String(Math.round(min / 1440))} d ago`;
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return `Finnhub call failed (${String(code)})`;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(label, value) {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = label;
  return node;
}

/** @returns {Promise<any[]>} */
async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
    throw new Error(`Finnhub answered ${String(res.status)}${hint}`);
  }
  /** @type {any} */
  const body = await res.json();
  return (Array.isArray(body) ? body : []).filter(
    (n) => typeof n?.headline === 'string' && n.headline.trim() !== '',
  );
}

/** Newest first, without the same story twice (same url or same headline). */
function clean(list) {
  const seen = new Set();
  const out = [];
  for (const n of [...list].sort((a, b) => (Number(b.datetime) || 0) - (Number(a.datetime) || 0))) {
    const url = typeof n.url === 'string' ? n.url : '';
    const head = n.headline.trim().toLowerCase();
    if ((url && seen.has(url)) || seen.has(head)) continue;
    if (url) seen.add(url);
    seen.add(head);
    out.push(n);
  }
  return out;
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void dash.storage.set('read', [...read].slice(-KEEP_READ));
    void dash.storage.set('filter', { q: query, unread: unreadOnly });
  }, 800);
}

function markRead(n) {
  const k = keyOf(n);
  if (read.has(k)) return;
  read.delete(k);
  read.add(k);
  save();
}

const items = () => (tab === 'Market' ? (market[category] ?? []) : watch);

function shown() {
  const q = query.trim().toLowerCase();
  return items().filter(
    (n) =>
      (!source || n.source === source) &&
      (!unreadOnly || !read.has(keyOf(n))) &&
      (!q ||
        n.headline.toLowerCase().includes(q) ||
        (typeof n.summary === 'string' && n.summary.toLowerCase().includes(q)) ||
        (typeof n.related === 'string' && n.related.toLowerCase().includes(q))),
  );
}

function row(n) {
  const k = keyOf(n);
  const li = el('li', read.has(k) ? '' : 'new');
  const head = el('button', 'head', n.headline);
  head.type = 'button';
  head.setAttribute('aria-expanded', String(open.has(k)));
  head.addEventListener('click', () => {
    if (open.has(k)) open.delete(k);
    else open.add(k);
    markRead(n);
    draw();
  });
  const meta = el('div', 'meta');
  const when = typeof n.datetime === 'number' && n.datetime > 0 ? ago(n.datetime) : '';
  meta.append(
    el('span', '', [n.source, when].filter((s) => typeof s === 'string' && s !== '').join(' · ')),
  );
  const tickers = typeof n.related === 'string' ? n.related.split(',') : [];
  for (const t of tickers
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .slice(0, 4))
    meta.append(el('span', 'tick', t));
  li.append(head, meta);
  if (open.has(k)) {
    const p = el(
      'p',
      'summary',
      typeof n.summary === 'string' && n.summary.trim() !== '' ? n.summary : 'No summary.',
    );
    if (typeof n.url === 'string' && /^https?:\/\//u.test(n.url)) {
      const a = el('a', '', 'Read the article');
      a.href = n.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      p.append(a);
    }
    li.append(p);
  }
  return li;
}

function draw() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
  for (const b of document.querySelectorAll('[data-cat]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === category));
  $('cats').hidden = tab !== 'Market';
  const unread = (list) => list.filter((n) => !read.has(keyOf(n))).length;
  const um = unread(market[category] ?? []);
  const uw = unread(watch);
  $('unreadMarket').textContent = um > 0 ? String(um) : '';
  $('unreadWatchlist').textContent = uw > 0 ? String(uw) : '';

  const sources = [
    ...new Set(
      items()
        .map((n) => n.source)
        .filter((s) => typeof s === 'string' && s !== ''),
    ),
  ].sort();
  if (source && !sources.includes(source)) source = '';
  const select = $('source');
  select.replaceChildren(option('All sources', ''), ...sources.map((s) => option(s, s)));
  select.value = source;

  const list = shown();
  if (list.length > 0) $('list').replaceChildren(...list.slice(0, 80).map(row));
  else {
    let text = 'No headlines right now';
    if (tab === 'Watchlist' && symbols.length === 0) text = 'Add symbols in the pane settings';
    else if (items().length > 0) text = 'Nothing matches the filter';
    $('list').replaceChildren(el('li', 'empty', text));
  }
}

async function loadMarket() {
  const asked = category;
  market[asked] = clean(await get(`/news?category=${encodeURIComponent(asked)}`, 300));
}

async function loadWatch(force = false) {
  const key = symbols.join(',');
  if (!force && key === watchKey && Date.now() - watchedAt < WATCH_EVERY) return;
  const from = new Date();
  from.setDate(from.getDate() - 3);
  const lists = await Promise.all(
    symbols.map((s) =>
      get(
        `/company-news?symbol=${encodeURIComponent(s)}&from=${iso(from)}&to=${iso(new Date())}`,
        1800,
      ),
    ),
  );
  watch = clean(lists.flat());
  watchKey = key;
  watchedAt = Date.now();
}

async function load() {
  try {
    await Promise.all([loadMarket(), loadWatch()]);
    draw();
    const time = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`Updated ${time}`);
  } catch (err) {
    draw();
    say(err.code ? dashText(err.code) : String(err.message || 'Could not read the news'), true);
  }
}

function setProps(props) {
  const list = Array.isArray(props.symbols) ? props.symbols : [];
  symbols = [
    ...new Set(list.map((s) => String(s).trim().toUpperCase()).filter((s) => s !== '')),
  ].slice(0, 10);
  category = CATS.includes(String(props.category)) ? String(props.category) : 'general';
  tab = props.tab === 'Watchlist' ? 'Watchlist' : 'Market';
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab') === 'Watchlist' ? 'Watchlist' : 'Market';
    draw();
  });
for (const b of document.querySelectorAll('[data-cat]'))
  b.addEventListener('click', () => {
    category = String(b.getAttribute('data-cat'));
    draw();
    if (!market[category])
      loadMarket()
        .then(draw)
        .catch((err) =>
          say(err.code ? dashText(err.code) : String(err.message || 'Could not read'), true),
        );
  });
$('q').addEventListener('input', () => {
  query = $('q').value;
  draw();
  save();
});
$('source').addEventListener('change', () => {
  source = $('source').value;
  draw();
});
$('unread').addEventListener('change', () => {
  unreadOnly = $('unread').checked;
  draw();
  save();
});
$('markAll').addEventListener('click', () => {
  for (const n of shown()) {
    read.delete(keyOf(n));
    read.add(keyOf(n));
  }
  save();
  draw();
});

async function start() {
  /** @type {any} */
  const kept = await dash.storage.get('read').catch(() => undefined);
  if (Array.isArray(kept)) read = new Set(kept.map(String).slice(-KEEP_READ));
  /** @type {any} */
  const filter = await dash.storage.get('filter').catch(() => undefined);
  if (typeof filter?.q === 'string') query = filter.q.slice(0, 100);
  unreadOnly = filter?.unread === true;
  $('q').value = query;
  $('unread').checked = unreadOnly;
  dash.refresh(600, load);
}

setProps(dash.props);
dash.onProps((props) => {
  setProps(props);
  void Promise.all([loadMarket(), loadWatch(true)])
    .then(draw)
    .catch((err) =>
      say(err.code ? dashText(err.code) : String(err.message || 'Could not read'), true),
    );
});
void start();
