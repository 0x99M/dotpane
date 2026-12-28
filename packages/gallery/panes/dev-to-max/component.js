// A DEV (dev.to) reading list: one tab per tag plus Top this week, fetched one tab at a time every
// 15 minutes with your own DEV API key. Read marks and a saved list live in the pane's storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const TOP = 'Top this week';
const SAVED = 'Saved';
const MAX_READ = 500;
const MAX_SAVED = 50;

const tabsEl = document.getElementById('tabs');
const list = document.getElementById('list');
const summary = document.getElementById('summary');
const status = document.getElementById('status');
const hideRead = /** @type {HTMLInputElement} */ (document.getElementById('hide-read'));

let tab = '';
let articles = [];
let read = new Set();
let saved = [];
let loading = 0;

function cleanTag(value) {
  const tag = String(value ?? '')
    .trim()
    .replace(/^#/u, '')
    .toLowerCase();
  return /^[a-z0-9]{1,30}$/u.test(tag) ? tag : '';
}

function tags() {
  const raw = Array.isArray(dash.props.tags) ? dash.props.tags : [];
  const clean = [...new Set(raw.map(cleanTag).filter(Boolean))].slice(0, 6);
  return clean.length ? clean : ['javascript'];
}

function tabNames() {
  return [...tags().map((t) => `#${t}`), TOP, SAVED];
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function link(el, url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:') return false;
    el.href = u.href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return true;
  } catch {
    return false;
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your DEV API key in settings';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'DEV took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function url(name) {
  if (name === TOP) {
    const t = cleanTag(dash.props.topTag);
    return `https://dev.to/api/articles?top=7&per_page=30${t ? `&tag=${t}` : ''}`;
  }
  return `https://dev.to/api/articles?tag=${name.slice(1)}&per_page=30`;
}

function bar(value, max) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bar');
  svg.setAttribute('viewBox', '0 0 72 22');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${value} reactions`);
  const track = document.createElementNS(ns, 'rect');
  track.setAttribute('class', 'track');
  track.setAttribute('width', '72');
  track.setAttribute('height', '22');
  track.setAttribute('rx', '4');
  const fill = document.createElementNS(ns, 'rect');
  fill.setAttribute('class', 'fill');
  fill.setAttribute('width', String(Math.max(2, Math.round((value / Math.max(max, 1)) * 72))));
  fill.setAttribute('height', '22');
  fill.setAttribute('rx', '4');
  const text = document.createElementNS(ns, 'text');
  text.setAttribute('x', '6');
  text.setAttribute('y', '15');
  text.textContent = `♥ ${value}`;
  svg.append(track, fill, text);
  return svg;
}

async function persist(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log(`could not save ${key}:`, err.code ?? err);
  }
}

function markRead(id) {
  read.delete(id);
  read.add(id);
  read = new Set([...read].slice(-MAX_READ));
  render();
  void persist('read', [...read]);
}

function toggleSave(a) {
  const id = String(a.id);
  if (saved.some((s) => s.id === id)) saved = saved.filter((s) => s.id !== id);
  else
    saved = [
      {
        id,
        title: String(a.title).slice(0, 300),
        url: String(a.url).slice(0, 500),
        author: String(a.user?.name ?? '').slice(0, 80),
        minutes: Number(a.reading_time_minutes) || 1,
        reactions: Number(a.public_reactions_count) || 0,
        comments: Number(a.comments_count) || 0,
        published: String(a.published_at ?? ''),
      },
      ...saved,
    ].slice(0, MAX_SAVED);
  render();
  void persist('saved', saved);
}

function row(a, max) {
  const id = String(a.id);
  const li = document.createElement('li');
  if (read.has(id)) li.classList.add('read');
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = String(a.title);
  title.title = String(a.title);
  link(title, a.url);
  title.addEventListener('click', () => markRead(id));

  const reactions = Number(a.public_reactions_count ?? a.reactions) || 0;
  const comments = Number(a.comments_count ?? a.comments) || 0;
  const minutes = Number(a.reading_time_minutes ?? a.minutes) || 1;
  const author = String(a.user?.name ?? a.author ?? '');
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [
    author,
    `${minutes} min read`,
    `${comments} comment${comments === 1 ? '' : 's'}`,
    ago(a.published_at ?? a.published),
  ]
    .filter(Boolean)
    .join(' · ');

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'save';
  const isSaved = saved.some((s) => s.id === id);
  save.setAttribute('aria-pressed', String(isSaved));
  save.textContent = isSaved ? 'Saved' : 'Save';
  save.setAttribute('aria-label', `${isSaved ? 'Remove' : 'Save'} ${String(a.title)}`);
  save.addEventListener('click', () => toggleSave(a));

  li.append(title, bar(reactions, max), save, meta);
  return li;
}

function renderTabs() {
  const names = tabNames();
  if (!names.includes(tab)) tab = names[0];
  tabsEl.replaceChildren(
    ...names.map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(name === tab));
      b.textContent = name === SAVED ? `${SAVED} (${saved.length})` : name;
      b.addEventListener('click', () => {
        if (name === tab) return;
        tab = name;
        articles = [];
        render();
        if (tab !== SAVED) void load();
        void persist('tab', tab);
      });
      return b;
    }),
  );
}

function render() {
  renderTabs();
  const items = tab === SAVED ? saved : articles;
  const max = Math.max(
    1,
    ...items.map((a) => Number(a.public_reactions_count ?? a.reactions) || 0),
  );
  const shown = items.filter((a) => !(hideRead.checked && read.has(String(a.id))));
  if (tab === SAVED && saved.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Nothing saved yet. Use Save on any article.';
    list.replaceChildren(li);
  } else {
    list.replaceChildren(...shown.map((a) => row(a, max)));
  }
  const unread = items.filter((a) => !read.has(String(a.id))).length;
  const minutes = items
    .filter((a) => !read.has(String(a.id)))
    .reduce((sum, a) => sum + (Number(a.reading_time_minutes ?? a.minutes) || 1), 0);
  summary.textContent = `${unread} unread of ${items.length} · ${minutes} min of reading`;
  if (tab === SAVED) status.textContent = '';
}

async function load() {
  if (tab === SAVED) return;
  const mine = ++loading;
  const name = tab;
  status.textContent = 'Loading…';
  try {
    const res = await dash.fetch(url(name), {
      headers: {
        accept: 'application/vnd.forem.api-v1+json',
        'api-key': '{{secrets.DEV_API_KEY}}',
      },
      cache: 600,
    });
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent =
        res.status === 401 ? 'DEV answered 401 — check the API key' : `DEV answered ${res.status}`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const all = (Array.isArray(body) ? body : []).filter(
      (a) => a && typeof a.title === 'string' && a.id !== undefined,
    );
    articles =
      name === TOP
        ? all.sort((a, b) => (b.public_reactions_count || 0) - (a.public_reactions_count || 0))
        : all.sort((a, b) => (Date.parse(b.published_at) || 0) - (Date.parse(a.published_at) || 0));
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

hideRead.addEventListener('change', () => {
  render();
  void persist('hideRead', hideRead.checked);
});

async function start() {
  try {
    const [r, s, t, h] = await Promise.all([
      dash.storage.get('read'),
      dash.storage.get('saved'),
      dash.storage.get('tab'),
      dash.storage.get('hideRead'),
    ]);
    if (Array.isArray(r)) read = new Set(r.map(String).slice(-MAX_READ));
    if (Array.isArray(s))
      saved = s.filter((a) => a && typeof a.title === 'string').slice(0, MAX_SAVED);
    if (typeof t === 'string' && tabNames().includes(t) && t !== SAVED) tab = t;
    hideRead.checked = h === true;
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(900, load);
}

dash.onProps(() => {
  articles = [];
  render();
  void load();
});
void start();
