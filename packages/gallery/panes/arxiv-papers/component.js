// Lists the newest papers in an arXiv category from the arXiv API (Atom XML, read with DOMParser).
// arXiv asks for at most one request every 3 seconds, so the pane checks once an hour.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const ATOM = 'http://www.w3.org/2005/Atom';
const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

/** Sets an https link that opens in a new tab; anything else stays plain text. */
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
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'arXiv took too long to answer.';
  return code ? `Could not reach arXiv (${code}).` : 'Could not reach arXiv.';
}

/** Direct children of `el` with this namespace and local name. */
const children = (el, name) =>
  [...el.children].filter((c) => c.localName === name && c.namespaceURI === ATOM);
const text = (el, name) => (children(el, name)[0]?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function papers(xml) {
  // The XML declaration adds nothing here, and some parsers reject its single quotes.
  const doc = new DOMParser().parseFromString(
    xml.replace(/^\s*<\?xml[^>]*\?>/u, ''),
    'application/xml',
  );
  if (doc.getElementsByTagName('parsererror').length || !doc.documentElement) return null;
  return children(doc.documentElement, 'entry').map((entry) => {
    const id = text(entry, 'id');
    const names = children(entry, 'author').map((a) => text(a, 'name'));
    const abs = id.replace(/^http:\/\//u, 'https://');
    return {
      title: text(entry, 'title'),
      url: abs,
      authors: names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : ''),
      published: text(entry, 'published'),
    };
  });
}

function row(p) {
  const li = document.createElement('li');
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = p.title || 'Untitled';
  title.title = p.title;
  link(title, p.url);
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [p.authors, ago(p.published)].filter(Boolean).join(' · ');
  li.append(title, meta);
  return li;
}

async function load() {
  const cat = /^[a-z-]+(\.[A-Za-z-]+)?$/u.test(String(dash.props.category))
    ? String(dash.props.category)
    : 'cs.AI';
  document.getElementById('cat').textContent = cat;
  try {
    const res = await dash.fetch(
      `https://export.arxiv.org/api/query?search_query=cat:${cat}&sortBy=submittedDate&sortOrder=descending&max_results=15`,
      { cache: 3600 },
    );
    if (!res.ok) {
      status.textContent = `arXiv answered ${res.status}. Trying again later.`;
      return;
    }
    const found = papers(await res.text());
    if (found === null) {
      status.textContent = 'arXiv sent something unexpected. Trying again later.';
      return;
    }
    list.replaceChildren(...found.filter((p) => p.title).map(row));
    status.textContent = found.length ? '' : `No papers in ${cat} yet.`;
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
