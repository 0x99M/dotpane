// Watches several arXiv categories with ONE arXiv API call an hour (cat:A OR cat:B, Atom XML read
// with DOMParser). Filter by keywords, open abstracts in place, and keep a saved list in storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const ATOM = 'http://www.w3.org/2005/Atom';
const ARXIV = 'http://arxiv.org/schemas/atom';
const MAX_SAVED = 100;

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const cats = $('cats');
const summary = $('summary');
const status = $('status');
const filter = $('filter');
const tabNew = $('tab-new');
const tabSaved = $('tab-saved');

let papers = [];
let saved = [];
let view = 'new';
let only = '';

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
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'arXiv took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function categories() {
  const raw = Array.isArray(dash.props.categories) ? dash.props.categories : [];
  const clean = raw.map((c) => String(c).trim()).filter((c) => /^[a-z-]+(\.[A-Za-z-]+)?$/u.test(c));
  const unique = [...new Set(clean)].slice(0, 8);
  return unique.length ? unique : ['cs.AI'];
}

/** Direct children of `el` with this namespace and local name. */
const children = (el, name, ns = ATOM) =>
  [...el.children].filter((c) => c.localName === name && c.namespaceURI === ns);
const text = (el, name) => (children(el, name)[0]?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function parse(xml) {
  // The XML declaration adds nothing here, and some parsers reject its single quotes.
  const doc = new DOMParser().parseFromString(
    xml.replace(/^\s*<\?xml[^>]*\?>/u, ''),
    'application/xml',
  );
  if (doc.getElementsByTagName('parsererror').length || !doc.documentElement) return null;
  return children(doc.documentElement, 'entry')
    .map((entry) => {
      const url = text(entry, 'id').replace(/^http:\/\//u, 'https://');
      const names = children(entry, 'author').map((a) => text(a, 'name'));
      const primary = children(entry, 'primary_category', ARXIV)[0];
      return {
        id: url.replace(/^https:\/\/arxiv\.org\/abs\//u, ''),
        url,
        title: text(entry, 'title'),
        abstract: text(entry, 'summary'),
        authors: names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : ''),
        published: text(entry, 'published'),
        category: primary?.getAttribute('term') ?? '',
      };
    })
    .filter((p) => p.id && p.title);
}

function words() {
  return filter.value
    .toLowerCase()
    .split(/\s+/u)
    .filter((w) => w.length > 1)
    .slice(0, 10);
}

function matches(p, ws) {
  const hay = `${p.title} ${p.abstract ?? ''} ${p.authors}`.toLowerCase();
  return ws.every((w) => hay.includes(w));
}

/** The text split into plain strings and <mark> elements around the words. Never HTML. */
function marked(value, ws) {
  if (ws.length === 0) return [value];
  const re = new RegExp(
    `(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})`,
    'giu',
  );
  return value.split(re).map((part, i) => {
    if (i % 2 === 0) return part;
    const m = document.createElement('mark');
    m.textContent = part;
    return m;
  });
}

async function persist(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log(`could not save ${key}:`, err.code ?? err);
  }
}

function toggleSave(p) {
  if (saved.some((s) => s.id === p.id)) saved = saved.filter((s) => s.id !== p.id);
  else
    saved = [
      {
        id: p.id.slice(0, 40),
        title: p.title.slice(0, 400),
        authors: p.authors.slice(0, 200),
        published: p.published.slice(0, 40),
        category: p.category.slice(0, 40),
        abstract: (p.abstract ?? '').slice(0, 1500),
      },
      ...saved,
    ].slice(0, MAX_SAVED);
  saved = fitted(saved);
  render();
  void persist('saved', saved);
}

/**
 * One stored value holds at most 64 KB (LR-88): with long abstracts that is far fewer than
 * MAX_SAVED papers, so the oldest saved papers go first until the list fits.
 */
const SAVED_BYTES = 60_000;
function fitted(list) {
  const out = [...list];
  while (out.length > 1 && new TextEncoder().encode(JSON.stringify(out)).length > SAVED_BYTES)
    out.pop();
  return out;
}

function row(p, ws) {
  const li = document.createElement('li');
  const title = document.createElement('a');
  title.className = 'title';
  title.append(...marked(p.title, ws));
  link(title, p.url ?? `https://arxiv.org/abs/${encodeURIComponent(p.id)}`);

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'save';
  const isSaved = saved.some((s) => s.id === p.id);
  save.setAttribute('aria-pressed', String(isSaved));
  save.setAttribute('aria-label', `${isSaved ? 'Remove' : 'Save'} ${p.title}`);
  save.textContent = isSaved ? 'Saved' : 'Save';
  save.addEventListener('click', () => toggleSave(p));

  const meta = document.createElement('div');
  meta.className = 'meta';
  if (p.category) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = p.category;
    meta.append(badge);
  }
  meta.append([p.authors, ago(p.published)].filter(Boolean).join(' · '));
  li.append(title, save, meta);

  if (p.abstract) {
    const details = document.createElement('details');
    const sum = document.createElement('summary');
    sum.textContent = 'Abstract';
    const body = document.createElement('p');
    body.append(...marked(p.abstract, ws));
    details.append(sum, body);
    li.append(details);
  }
  return li;
}

function renderCats() {
  if (view !== 'new') {
    cats.replaceChildren();
    return;
  }
  const counts = new Map();
  for (const p of papers) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  const names = [...new Set([...categories(), ...counts.keys()])].filter(Boolean);
  if (only && !names.includes(only)) only = '';
  cats.replaceChildren(
    ...names.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(only === c));
      b.textContent = `${c} ${counts.get(c) ?? 0}`;
      b.title = only === c ? 'Show every category' : `Show only ${c} as primary category`;
      b.addEventListener('click', () => {
        only = only === c ? '' : c;
        render();
      });
      return b;
    }),
  );
}

function render() {
  tabNew.setAttribute('aria-selected', String(view === 'new'));
  tabSaved.setAttribute('aria-selected', String(view === 'saved'));
  tabSaved.textContent = `Saved (${saved.length})`;
  renderCats();
  const ws = words();
  const source = view === 'saved' ? saved : papers.filter((p) => !only || p.category === only);
  const shown = source.filter((p) => matches(p, ws));
  if (shown.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      view === 'saved' && saved.length === 0
        ? 'Nothing saved yet. Use Save on any paper.'
        : 'No papers match the filter.';
    list.replaceChildren(li);
  } else {
    list.replaceChildren(...shown.map((p) => row(p, ws)));
  }
  summary.textContent = `${shown.length} of ${source.length} papers${ws.length ? ' match the filter' : ''}`;
}

async function load() {
  const query = categories()
    .map((c) => `cat:${c}`)
    .join('+OR+');
  try {
    const res = await dash.fetch(
      `https://export.arxiv.org/api/query?search_query=${query}&sortBy=submittedDate&sortOrder=descending&max_results=40`,
      { cache: 3600 },
    );
    if (!res.ok) {
      status.textContent = `arXiv answered ${res.status}`;
      return;
    }
    const found = parse(await res.text());
    if (found === null) {
      status.textContent = 'arXiv sent something unexpected';
      return;
    }
    papers = found;
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    status.textContent = failure(err);
  }
}

tabNew.addEventListener('click', () => {
  view = 'new';
  render();
});
tabSaved.addEventListener('click', () => {
  view = 'saved';
  render();
});
let typing;
filter.addEventListener('input', () => {
  render();
  clearTimeout(typing);
  typing = setTimeout(() => void persist('filter', filter.value), 800);
});

async function start() {
  filter.value = String(dash.props.keywords ?? '').slice(0, 120);
  try {
    const [s, f] = await Promise.all([dash.storage.get('saved'), dash.storage.get('filter')]);
    if (Array.isArray(s))
      saved = s
        .filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string')
        .map((p) => ({
          id: p.id,
          title: p.title,
          authors: String(p.authors ?? ''),
          published: String(p.published ?? ''),
          category: String(p.category ?? ''),
          abstract: String(p.abstract ?? ''),
        }))
        .slice(0, MAX_SAVED);
    if (typeof f === 'string') filter.value = f.slice(0, 120);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(3600, load);
}

dash.onProps((props) => {
  filter.value = String(props.keywords ?? '').slice(0, 120);
  void load();
});
void start();
