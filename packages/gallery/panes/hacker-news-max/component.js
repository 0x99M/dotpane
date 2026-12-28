// Reads Hacker News through the HN Algolia API (one call per list, every 10 minutes): Top, New,
// Best, Ask and Show tabs, your keywords highlighted, and opened stories kept as read in storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://hn.algolia.com/api/v1';
const FIELDS =
  'attributesToRetrieve=title,url,points,num_comments,author,created_at_i&attributesToHighlight=none';
const TABS = ['Top', 'New', 'Best', 'Ask', 'Show'];
const MAX_READ = 500;

const list = document.getElementById('list');
const summary = document.getElementById('summary');
const status = document.getElementById('status');
const hideRead = /** @type {HTMLInputElement} */ (document.getElementById('hide-read'));
const tabButtons = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);

let tab = TABS.includes(String(dash.props.tab)) ? String(dash.props.tab) : 'Top';
let read = new Set();
let hits = [];
let loading = 0;

function since(days) {
  return Math.floor((Date.now() / 1000 - days * 86400) / 3600) * 3600;
}

function url(name, count) {
  const recent = `numericFilters=created_at_i%3E${since(2)}`;
  const by = {
    Top: `search?tags=front_page`,
    New: `search_by_date?tags=story`,
    Best: `search?tags=story&${recent}`,
    Ask: `search?tags=ask_hn&${recent}`,
    Show: `search?tags=show_hn&${recent}`,
  };
  return `${API}/${by[name]}&hitsPerPage=${count}&${FIELDS}`;
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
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

function host(href) {
  try {
    return new URL(String(href)).hostname.replace(/^www\./u, '');
  } catch {
    return '';
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'HN search took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function keywords() {
  const raw = Array.isArray(dash.props.keywords) ? dash.props.keywords : [];
  return raw
    .map((k) => String(k).trim())
    .filter((k) => k.length > 0 && k.length <= 60)
    .slice(0, 20);
}

/** Splits the title into text and <mark> nodes around the keywords. Text only, never HTML. */
function highlighted(title, words) {
  if (words.length === 0) return [title];
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'giu');
  return title.split(re).map((part, i) => {
    if (i % 2 === 0) return part;
    const mark = document.createElement('mark');
    mark.textContent = part;
    return mark;
  });
}

function bar(points, max) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bar');
  svg.setAttribute('viewBox', '0 0 72 22');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${points} points`);
  const track = document.createElementNS(ns, 'rect');
  track.setAttribute('class', 'track');
  track.setAttribute('width', '72');
  track.setAttribute('height', '22');
  track.setAttribute('rx', '4');
  const fill = document.createElementNS(ns, 'rect');
  fill.setAttribute('class', 'fill');
  fill.setAttribute('width', String(Math.max(2, Math.round((points / Math.max(max, 1)) * 72))));
  fill.setAttribute('height', '22');
  fill.setAttribute('rx', '4');
  const text = document.createElementNS(ns, 'text');
  text.setAttribute('x', '6');
  text.setAttribute('y', '15');
  text.textContent = String(points);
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

function row(hit, rank, words, max) {
  const id = String(hit.objectID);
  const li = document.createElement('li');
  const title = typeof hit.title === 'string' ? hit.title : '(untitled)';
  const isHit = words.some((w) => title.toLowerCase().includes(w.toLowerCase()));
  if (read.has(id)) li.classList.add('read');
  if (isHit) li.classList.add('hit');

  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = `${rank}.`;
  const discussion = `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`;
  const a = document.createElement('a');
  a.className = 'title';
  a.title = title;
  a.append(...highlighted(title, words));
  if (!link(a, hit.url)) link(a, discussion);
  a.addEventListener('click', () => void markRead([id]));

  const meta = document.createElement('div');
  meta.className = 'meta';
  const comments = document.createElement('a');
  const n = Number(hit.num_comments) || 0;
  comments.textContent = `${n} comment${n === 1 ? '' : 's'}`;
  link(comments, discussion);
  comments.addEventListener('click', () => void markRead([id]));
  const site = host(hit.url);
  const by = typeof hit.author === 'string' ? ` · ${hit.author}` : '';
  meta.append(comments, `${by} · ${ago(Number(hit.created_at_i))}${site ? ` · ${site}` : ''}`);

  li.append(num, a, bar(Number(hit.points) || 0, max), meta);
  return li;
}

function render() {
  const words = keywords();
  const max = Math.max(1, ...hits.map((h) => Number(h.points) || 0));
  const shown = hits
    .map((h, i) => ({ h, rank: i + 1 }))
    .filter(({ h }) => !(hideRead.checked && read.has(String(h.objectID))));
  list.replaceChildren(...shown.map(({ h, rank }) => row(h, rank, words, max)));
  const unread = hits.filter((h) => !read.has(String(h.objectID))).length;
  const matching = hits.filter((h) =>
    words.some((w) => String(h.title).toLowerCase().includes(w.toLowerCase())),
  ).length;
  summary.textContent = `${unread} unread of ${hits.length}${words.length ? ` · ${matching} match your keywords` : ''}`;
  for (const b of tabButtons) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count)) || 30, 10), 50);
  const mine = ++loading;
  const name = tab;
  status.textContent = 'Loading…';
  try {
    const res = await dash.fetch(url(name, count), { cache: 300 });
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent = `HN search answered ${res.status}`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    hits = Array.isArray(body?.hits) ? body.hits.filter((h) => h && h.objectID) : [];
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

for (const b of tabButtons) {
  b.addEventListener('click', () => {
    if (tab === b.dataset.tab) return;
    tab = String(b.dataset.tab);
    hits = [];
    render();
    void load();
    dash.storage.set('tab', tab).catch(() => undefined);
  });
}
hideRead.addEventListener('change', () => {
  render();
  dash.storage.set('hideRead', hideRead.checked).catch(() => undefined);
});
document.getElementById('mark-all').addEventListener('click', () => {
  void markRead(hits.map((h) => String(h.objectID)));
});

async function start() {
  try {
    const [saved, savedTab, savedHide] = await Promise.all([
      dash.storage.get('read'),
      dash.storage.get('tab'),
      dash.storage.get('hideRead'),
    ]);
    if (Array.isArray(saved)) read = new Set(saved.map(String).slice(-MAX_READ));
    if (TABS.includes(String(savedTab))) tab = String(savedTab);
    hideRead.checked = savedHide === true;
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(600, load);
}

dash.onProps(() => {
  render();
  void load();
});
void start();
