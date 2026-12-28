// Watches Hacker News for up to four keywords (one HN Algolia search each, every 15 minutes),
// in stories and comments, and counts the mentions that are new since you last looked.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://hn.algolia.com/api/v1/search_by_date';
const FIELDS =
  'typoTolerance=false&attributesToRetrieve=title,url,points,num_comments,author,created_at_i,comment_text,story_title,story_id&attributesToHighlight=none';
const DAY = 86400;

const chips = document.getElementById('chips');
const list = document.getElementById('list');
const summary = document.getElementById('summary');
const status = document.getElementById('status');

/** keyword -> unix seconds of the newest mention already seen. Saved in storage. */
let seen = {};
/** `seen` as it was when the mentions were loaded, so new rows stay marked until the next load. */
let seenAtLoad = {};
/** keyword -> mentions, newest first. */
let results = new Map();
let active = 'All';
let loading = 0;

function words() {
  const raw = Array.isArray(dash.props.keywords) ? dash.props.keywords : [];
  const out = [];
  for (const k of raw) {
    const w = String(k).trim().slice(0, 100);
    if (w && !out.some((o) => o.toLowerCase() === w.toLowerCase())) out.push(w);
  }
  return out.slice(0, 4);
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

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'HN search took too long';
  return code ? `Could not search (${code})` : 'Could not search';
}

const parser = new DOMParser();
/** HN comment HTML as plain text: parsed, never inserted. */
function plain(html) {
  return (parser.parseFromString(String(html), 'text/html').body.textContent ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function highlighted(text, word) {
  const parts = [];
  const lower = text.toLowerCase();
  const needle = word.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(needle); needle && at >= 0; at = lower.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(at, at + needle.length);
    parts.push(mark);
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}

/** A short piece of the comment around the first mention of the keyword. */
function around(text, word) {
  const at = text.toLowerCase().indexOf(word.toLowerCase());
  if (at < 60) return text.slice(0, 220);
  return `…${text.slice(at - 50, at + 170)}`;
}

function baseline(word, saved) {
  const t = Number(saved[word]);
  return Number.isFinite(t) && t > 0 ? t : Date.now() / 1000 - DAY;
}

function newCount(word) {
  const since = baseline(word, seen);
  return (results.get(word) ?? []).filter((h) => h.created > since).length;
}

function mention(hit, word) {
  const isComment = typeof hit.comment_text === 'string';
  const storyId = isComment ? hit.story_id : hit.objectID;
  return {
    id: String(hit.objectID),
    word,
    isComment,
    created: Number(hit.created_at_i) || 0,
    title: String((isComment ? hit.story_title : hit.title) ?? '(untitled)'),
    url: isComment ? '' : hit.url,
    text: isComment ? plain(hit.comment_text) : '',
    author: typeof hit.author === 'string' ? hit.author : '',
    points: Number(hit.points) || 0,
    comments: Number(hit.num_comments) || 0,
    item: `https://news.ycombinator.com/item?id=${encodeURIComponent(String(hit.objectID))}`,
    story: `https://news.ycombinator.com/item?id=${encodeURIComponent(String(storyId))}`,
  };
}

function row(m) {
  const li = document.createElement('li');
  if (m.created > baseline(m.word, seenAtLoad)) li.classList.add('new');
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = m.isComment ? 'Comment' : 'Story';
  const title = document.createElement('a');
  title.className = 'title';
  title.title = m.title;
  title.append(...(m.isComment ? [m.title] : highlighted(m.title, m.word)));
  if (!link(title, m.url)) link(title, m.story);
  li.append(kind, title);
  if (m.isComment && m.text) {
    const excerpt = document.createElement('div');
    excerpt.className = 'excerpt';
    excerpt.append(...highlighted(around(m.text, m.word), m.word));
    li.append(excerpt);
  }
  const meta = document.createElement('div');
  meta.className = 'meta';
  const word = document.createElement('span');
  word.className = 'word';
  word.textContent = m.word;
  const open = document.createElement('a');
  open.textContent = m.isComment
    ? 'comment'
    : `${m.comments} comment${m.comments === 1 ? '' : 's'}`;
  link(open, m.item);
  const by = m.author ? ` · ${m.author}` : '';
  const points = m.isComment ? '' : ` · ${m.points} points`;
  meta.append(word, ' · ', open, `${points}${by} · ${ago(m.created)}`);
  li.append(meta);
  return li;
}

function chip(name, count) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', String(name === active));
  const label = document.createElement('span');
  label.textContent = name;
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = count > 0 ? String(count) : '';
  b.append(label, badge);
  b.addEventListener('click', () => {
    active = name;
    if (name !== 'All') void markSeen([name]);
    else render();
  });
  return b;
}

function render() {
  const list_ = words();
  if (active !== 'All' && !list_.includes(active)) active = 'All';
  const counts = list_.map((w) => newCount(w));
  const total = counts.reduce((a, b) => a + b, 0);
  chips.replaceChildren(chip('All', total), ...list_.map((w, i) => chip(w, counts[i])));
  const shown = (active === 'All' ? list_ : [active])
    .flatMap((w) => results.get(w) ?? [])
    .sort((a, b) => b.created - a.created);
  const unique = shown.filter((m, i) => shown.findIndex((o) => o.id === m.id) === i);
  list.replaceChildren(...unique.slice(0, 80).map(row));
  if (list_.length === 0) summary.textContent = 'Add keywords in the settings.';
  else if (unique.length === 0) summary.textContent = 'No mentions yet.';
  else summary.textContent = `${total} new since your last visit · ${unique.length} shown`;
}

async function markSeen(names) {
  for (const w of names) {
    const newest = Math.max(0, ...(results.get(w) ?? []).map((m) => m.created));
    if (newest > 0) seen[w] = newest;
  }
  render();
  try {
    await dash.storage.set('seen', seen);
  } catch (err) {
    dash.log('could not save:', err.code ?? err);
  }
}

async function search(word, tags) {
  const url = `${API}?query=${encodeURIComponent(word)}&tags=${tags}&hitsPerPage=20&${FIELDS}`;
  const res = await dash.fetch(url, { cache: 600 });
  if (!res.ok) throw new Error(`HN search answered ${res.status}`);
  const body = /** @type {any} */ (await res.json());
  const hits = Array.isArray(body?.hits) ? body.hits.filter((h) => h && h.objectID) : [];
  return hits.map((h) => mention(h, word));
}

async function load() {
  const list_ = words();
  const tags = dash.props.comments === false ? 'story' : '(story,comment)';
  const mine = ++loading;
  status.textContent = 'Searching…';
  const settled = await Promise.allSettled(list_.map((w) => search(w, tags)));
  if (mine !== loading) return;
  const next = new Map();
  let failed = '';
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') next.set(list_[i], r.value);
    else {
      next.set(list_[i], results.get(list_[i]) ?? []);
      failed =
        r.reason instanceof Error && !('code' in r.reason) ? r.reason.message : failure(r.reason);
    }
  });
  results = next;
  seenAtLoad = { ...seen };
  status.textContent =
    failed ||
    `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  render();
}

document.getElementById('seen-all').addEventListener('click', () => void markSeen(words()));

async function start() {
  try {
    const saved = await dash.storage.get('seen');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) seen = { ...saved };
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  seenAtLoad = { ...seen };
  render();
  dash.refresh(900, load);
}

dash.onProps(() => void load());
void start();
