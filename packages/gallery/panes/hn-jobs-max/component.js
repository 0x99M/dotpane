// A job board over the Hacker News "Who is hiring?" thread: every job post in one call each hour,
// filtered in the pane by words, remote or on-site and free text, with starred posts kept in storage.
const API = 'https://hn.algolia.com/api/v1/search_by_date';
const list = document.getElementById('list');
const note = document.getElementById('note');
const input = /** @type {HTMLInputElement} */ (document.getElementById('text'));
const parser = new DOMParser();

/** @typedef {{ id: string, company: string, rest: string, line: string, at: number, remote: boolean, onsite: boolean, html: string, text: string }} Post */
/** @type {Post[]} */
let posts = [];
/** @type {Map<string, { id: string, company: string, rest: string, line: string, at: number, remote: boolean, thread: string }>} */
let saved = new Map();
let words = [];
let active = new Set();
let tab = 'match';
let open = '';
let threadTitle = '';

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'HN search took too long to answer';
    default:
      return err?.code ? `Could not search HN (${err.code})` : 'Could not read HN search’s answer';
  }
}

/** HN comment HTML as plain text: parsed, never inserted. Paragraphs become blank lines. */
function plain(html, keepLines = false) {
  const marked = keepLines ? String(html).replace(/<p>/giu, '\n\n') : String(html);
  const text = parser.parseFromString(marked, 'text/html').body.textContent ?? '';
  return keepLines ? text.trim() : text.replace(/\s+/gu, ' ').trim();
}

function toPost(hit) {
  const html = String(hit.comment_text ?? '');
  const line = plain(html.split(/<p>/iu)[0]).slice(0, 300);
  const parts = line.split(/\s+[|•·–—-]\s+|\s*\|\s*/u).filter(Boolean);
  const remote = /\bremote\b/iu.test(line);
  return {
    id: String(hit.objectID).replace(/\D/gu, ''),
    company: parts[0] ?? line,
    rest: parts.slice(1).join(' · '),
    line,
    at: Number(hit.created_at_i) || 0,
    remote,
    onsite: !remote || /\b(on-?site|in[- ]office|hybrid)\b/iu.test(line),
    html,
    text: plain(html).toLowerCase(),
  };
}

function mentions(post, word) {
  const w = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(^|[^a-z0-9+#])${w}($|[^a-z0-9+#])`, 'u').test(post.text);
}

function ago(seconds) {
  const days = Math.round((Date.now() / 1000 - seconds) / 86_400);
  if (days < 1) return `${Math.max(Math.round((Date.now() / 1000 - seconds) / 3600), 1)} h`;
  return `${days} d`;
}

function matches() {
  const every = dash.props.match === 'Every word';
  const where = String(dash.props.where ?? 'Anywhere');
  const query = input.value.trim().toLowerCase();
  const on = words.filter((w) => active.has(w));
  return posts.filter((p) => {
    if (on.length && !(every ? on.every((w) => mentions(p, w)) : on.some((w) => mentions(p, w))))
      return false;
    if (where === 'Remote only' && !p.remote) return false;
    if (where === 'On-site only' && !p.onsite) return false;
    return !query || p.text.includes(query);
  });
}

async function saveAll() {
  try {
    await dash.storage.set('saved', [...saved.values()].slice(-100));
  } catch {
    note.textContent = 'Could not save the star — try again in a minute';
  }
}

/** @param {Post} p @param {string} [from] the thread a saved post came from */
function row(p, from = '') {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'job';
  b.setAttribute('aria-expanded', String(open === p.id));
  const top = document.createElement('span');
  top.className = 'top';
  const name = document.createElement('span');
  name.className = 'company';
  name.textContent = p.company;
  top.append(name);
  if (p.remote) {
    const r = document.createElement('span');
    r.className = 'remote';
    r.textContent = 'Remote';
    top.append(r);
  }
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = p.at ? ago(p.at) : '';
  top.append(age);
  const rest = document.createElement('span');
  rest.className = 'rest';
  rest.textContent = p.rest || p.line;
  b.append(top, rest);
  b.addEventListener('click', () => {
    open = open === p.id ? '' : p.id;
    draw();
  });
  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'star';
  const isSaved = saved.has(p.id);
  star.setAttribute('aria-pressed', String(isSaved));
  star.setAttribute('aria-label', isSaved ? `Remove ${p.company} from saved` : `Save ${p.company}`);
  star.textContent = isSaved ? '★' : '☆';
  star.addEventListener('click', () => {
    if (saved.has(p.id)) saved.delete(p.id);
    else
      saved.set(p.id, {
        id: p.id,
        company: p.company,
        rest: p.rest,
        line: p.line,
        at: p.at,
        remote: p.remote,
        thread: threadTitle,
      });
    void saveAll();
    draw();
  });
  li.append(b, star);
  if (open === p.id) {
    const body = document.createElement('div');
    body.className = 'body';
    const full = posts.find((x) => x.id === p.id);
    body.textContent = full ? plain(full.html, true) : `${p.line}${from ? `\n\nFrom ${from}` : ''}`;
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Open on Hacker News';
    go.addEventListener('click', () => {
      void dash.openLink(`https://news.ycombinator.com/item?id=${p.id}`);
    });
    body.append(go);
    li.append(body);
  }
  return li;
}

function draw() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
  document.getElementById('words').replaceChildren(
    ...words.map((w) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'word';
      b.setAttribute('aria-pressed', String(active.has(w)));
      b.textContent = `${w} ${posts.filter((p) => mentions(p, w)).length}`;
      b.addEventListener('click', () => {
        if (active.has(w)) active.delete(w);
        else active.add(w);
        draw();
      });
      return b;
    }),
  );
  const count = document.getElementById('count');
  if (tab === 'saved') {
    const items = [...saved.values()].sort((a, b) => b.at - a.at);
    count.textContent = `${items.length} saved post${items.length === 1 ? '' : 's'}`;
    list.replaceChildren(
      ...items.map((s) => row({ ...s, onsite: !s.remote, html: '', text: '' }, s.thread)),
    );
    if (!items.length) count.textContent = 'Star a post to keep it here';
    return;
  }
  const shown = matches().sort((a, b) => b.at - a.at);
  count.textContent = `${shown.length} of ${posts.length} posts match`;
  list.replaceChildren(...shown.slice(0, 200).map((p) => row(p)));
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab') ?? 'match';
    open = '';
    draw();
  });
input.addEventListener('input', () => draw());

async function load() {
  const stored = await dash.storage.get('saved').catch(() => undefined);
  if (Array.isArray(stored))
    saved = new Map(stored.filter((s) => s && s.id).map((s) => [String(s.id), s]));
  const next = [
    ...new Set(
      (Array.isArray(dash.props.words) ? dash.props.words : [])
        .map((w) => String(w).trim().toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, 12);
  if (next.join('|') !== words.join('|')) active = new Set(next);
  words = next;
  try {
    const res = await dash.fetch(
      `${API}?tags=story,author_whoishiring&hitsPerPage=9&attributesToRetrieve=title,created_at_i&attributesToHighlight=%5B%5D`,
      { cache: 3600 },
    );
    if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
    /** @type {{ hits?: { objectID: string, title: string }[] }} */
    const body = await res.json();
    const threads = (body.hits ?? []).filter((h) => /^ask hn: who is hiring\?/iu.test(h.title));
    const story = threads[dash.props.month === 'Last month' ? 1 : 0];
    if (!story) {
      note.textContent = 'No “Who is hiring?” thread found';
      return;
    }
    const id = String(story.objectID).replace(/\D/gu, '');
    threadTitle = story.title.replace(/^ask hn:\s*/iu, '');
    document.getElementById('thread').textContent = threadTitle;
    const all = await dash.fetch(
      `${API}?tags=comment,story_${id}&numericFilters=parent_id%3D${id}&hitsPerPage=1000&attributesToRetrieve=comment_text,created_at_i&attributesToHighlight=%5B%5D`,
      { cache: 1800 },
    );
    if (!all.ok) throw Object.assign(new Error('http'), { status: all.status });
    /** @type {{ hits?: { objectID: string, comment_text?: string, created_at_i: number }[] }} */
    const comments = await all.json();
    posts = (comments.hits ?? []).filter((h) => h.comment_text).map(toPost);
    note.textContent = '';
    draw();
  } catch (err) {
    note.textContent = err.status ? `HN search answered ${err.status}` : failure(err);
    draw();
  }
}

dash.refresh(3600, load);
dash.onProps(load);
