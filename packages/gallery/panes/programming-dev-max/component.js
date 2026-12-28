// Reads programming.dev, a Lemmy instance for programmers, through its public API: Hot, New and
// Top today, all communities or one at a time, one call per list every 10 minutes, read marks kept.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://programming.dev/api/v3';
const SORTS = { Hot: 'Hot', New: 'New', 'Top today': 'TopDay' };
const MAX_READ = 500;

const list = document.getElementById('list');
const chips = document.getElementById('chips');
const summary = document.getElementById('summary');
const status = document.getElementById('status');
const hideRead = /** @type {HTMLInputElement} */ (document.getElementById('hide-read'));
const sortButtons = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-sort]')]);

let sort = String(dash.props.sort) in SORTS ? String(dash.props.sort) : 'Hot';
let community = '';
let read = new Set();
let posts = [];
let loading = 0;

function communities() {
  const raw = Array.isArray(dash.props.communities) ? dash.props.communities : [];
  return [...new Set(raw.map((c) => String(c).trim().replace(/^!/u, '')))]
    .filter((c) => /^[A-Za-z0-9_]{1,60}(@[A-Za-z0-9.-]{1,100})?$/u.test(c))
    .slice(0, 12);
}

function url(count) {
  const where = community ? `community_name=${encodeURIComponent(community)}` : 'type_=Local';
  return `${API}/post/list?sort=${SORTS[sort]}&${where}&limit=${count}`;
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(String(iso))) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function link(el, href) {
  try {
    const u = new URL(String(href));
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
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'programming.dev took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function bar(score, max) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bar');
  svg.setAttribute('viewBox', '0 0 72 22');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Score ${score}`);
  const track = document.createElementNS(ns, 'rect');
  track.setAttribute('class', 'track');
  track.setAttribute('width', '72');
  track.setAttribute('height', '22');
  track.setAttribute('rx', '4');
  const fill = document.createElementNS(ns, 'rect');
  fill.setAttribute('class', 'fill');
  const share = Math.max(score, 0) / Math.max(max, 1);
  fill.setAttribute('width', String(Math.max(2, Math.round(share * 72))));
  fill.setAttribute('height', '22');
  fill.setAttribute('rx', '4');
  const text = document.createElementNS(ns, 'text');
  text.setAttribute('x', '6');
  text.setAttribute('y', '15');
  text.textContent = String(score);
  svg.append(track, fill, text);
  return svg;
}

async function markRead(ids) {
  for (const id of ids) {
    read.delete(id);
    read.add(id);
  }
  read = new Set([...read].slice(-MAX_READ));
  render();
  try {
    await dash.storage.set('read', [...read]);
  } catch (err) {
    dash.log('could not save read marks:', err.code ?? err);
  }
}

function row(view, rank, max) {
  const post = view.post;
  const counts = view.counts ?? {};
  const id = String(post.id);
  const li = document.createElement('li');
  if (read.has(id)) li.classList.add('read');

  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = `${rank}.`;
  const page = `https://programming.dev/post/${encodeURIComponent(id)}`;
  const name = /[\p{L}\p{N}\p{S}]/u.test(post.name) ? post.name : '(untitled)';
  const a = document.createElement('a');
  a.className = 'title';
  a.textContent = name;
  a.title = name;
  if (!link(a, post.url)) link(a, page);
  a.addEventListener('click', () => void markRead([id]));

  const meta = document.createElement('div');
  meta.className = 'meta';
  const where = document.createElement('span');
  where.className = 'community';
  where.textContent = typeof view.community?.name === 'string' ? view.community.name : '';
  const comments = document.createElement('a');
  const n = Number(counts.comments) || 0;
  comments.textContent = `${n} comment${n === 1 ? '' : 's'}`;
  link(comments, page);
  comments.addEventListener('click', () => void markRead([id]));
  const by = typeof view.creator?.name === 'string' ? ` · ${view.creator.name}` : '';
  meta.append(where, ' · ', comments, `${by} · ${ago(post.published)}`);

  li.append(num, a, bar(Number(counts.score) || 0, max), meta);
  return li;
}

function renderChips() {
  const names = ['', ...communities()];
  if (!names.includes(community)) community = '';
  chips.replaceChildren(
    ...names.map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name || 'All';
      b.setAttribute('aria-pressed', String(name === community));
      b.addEventListener('click', () => {
        if (community === name) return;
        community = name;
        posts = [];
        renderChips();
        render();
        void load();
        dash.storage.set('community', community).catch(() => undefined);
      });
      return b;
    }),
  );
}

function render() {
  const max = Math.max(1, ...posts.map((v) => Number(v.counts?.score) || 0));
  const shown = posts
    .map((v, i) => ({ v, rank: i + 1 }))
    .filter(({ v }) => !(hideRead.checked && read.has(String(v.post.id))));
  list.replaceChildren(...shown.map(({ v, rank }) => row(v, rank, max)));
  const unread = posts.filter((v) => !read.has(String(v.post.id))).length;
  const talk = posts.reduce((sum, v) => sum + (Number(v.counts?.comments) || 0), 0);
  summary.textContent = `${unread} unread of ${posts.length} · ${talk} comments in this list`;
  for (const b of sortButtons) b.setAttribute('aria-selected', String(b.dataset.sort === sort));
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count)) || 25, 10), 50);
  const mine = ++loading;
  const name = community;
  status.textContent = 'Loading…';
  try {
    const res = await dash.fetch(url(count), { cache: 300 });
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent =
        res.status === 404 && name
          ? `No community called ${name}`
          : `programming.dev answered ${res.status}`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    posts = (Array.isArray(body?.posts) ? body.posts : []).filter(
      (v) => v?.post && typeof v.post.name === 'string' && !v.post.nsfw,
    );
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

for (const b of sortButtons) {
  b.addEventListener('click', () => {
    if (sort === b.dataset.sort) return;
    sort = String(b.dataset.sort);
    posts = [];
    render();
    void load();
    dash.storage.set('sort', sort).catch(() => undefined);
  });
}
hideRead.addEventListener('change', () => {
  render();
  dash.storage.set('hideRead', hideRead.checked).catch(() => undefined);
});
document.getElementById('mark-all').addEventListener('click', () => {
  void markRead(posts.map((v) => String(v.post.id)));
});

async function start() {
  try {
    const [saved, savedSort, savedCommunity, savedHide] = await Promise.all([
      dash.storage.get('read'),
      dash.storage.get('sort'),
      dash.storage.get('community'),
      dash.storage.get('hideRead'),
    ]);
    if (Array.isArray(saved)) read = new Set(saved.map(String).slice(-MAX_READ));
    if (String(savedSort) in SORTS) sort = String(savedSort);
    if (typeof savedCommunity === 'string') community = savedCommunity;
    hideRead.checked = savedHide === true;
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  renderChips();
  render();
  dash.refresh(600, load);
}

dash.onProps(() => {
  renderChips();
  render();
  void load();
});
void start();
