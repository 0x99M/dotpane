// Several preprint searches through Europe PMC's keyless REST API (one call per search an hour):
// newest or most cited, a server filter, abstracts in place, the papers citing a preprint (on
// demand), author tabs and a saved list kept in storage.
const API = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const MAX_SAVED = 100;

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs');
const serversEl = $('servers');
const list = $('list');
const status = $('status');
const sortEl = $('sort');

/** @type {{ key: string, label: string, query: string }[]} */
let tabs = [];
/** @type {{ key: string, label: string, query: string }[]} */
let authorTabs = [];
let active = '';
let open = '';
const servers = new Set();
const results = new Map();
const citing = new Map();
let saved = [];

const plain = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

function ago(day) {
  const days = Math.floor(
    (Date.now() - Date.parse(`${String(day).slice(0, 10)}T00:00:00Z`)) / 864e5,
  );
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 30) return `${days} d ago`;
  return days < 365 ? `${Math.round(days / 30)} mo ago` : `${Math.round(days / 365)} y ago`;
}

const names = (s) => plain(s).replace(/\.$/u, '').split(', ').filter(Boolean);

function short(s) {
  const n = names(s);
  return n.slice(0, 3).join(', ') + (n.length > 3 ? ' et al.' : '');
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Europe PMC took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function compact(n) {
  return n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function persist() {
  try {
    await dash.storage.set('saved', saved);
  } catch (err) {
    dash.log('could not save:', err.code ?? err);
  }
}

function slim(p) {
  return {
    id: String(p.id ?? '').slice(0, 40),
    title: plain(p.title).slice(0, 400),
    authorString: names(p.authorString).slice(0, 12).join(', '),
    firstPublicationDate: String(p.firstPublicationDate ?? '').slice(0, 10),
    citedByCount: Number(p.citedByCount) || 0,
    server: plain(p.bookOrReportDetails?.publisher ?? p.server).slice(0, 60),
    abstract: plain(p.abstractText ?? p.abstract)
      .replace(/^Abstract\s*/iu, '')
      .slice(0, 1500),
  };
}

function sortKey() {
  return sortEl.value === 'cited' ? 'cited' : 'date';
}

async function search(tab) {
  const order = sortKey() === 'cited' ? 'sort_cited:y' : 'sort_date:y';
  const q = encodeURIComponent(`(${tab.query}) AND SRC:PPR ${order}`);
  const res = await dash.fetch(`${API}/search?query=${q}&format=json&pageSize=25&resultType=core`, {
    cache: 3600,
  });
  if (!res.ok) throw new Error(`Europe PMC answered ${res.status}`);
  /** @type {any} */
  const data = await res.json();
  const items = (Array.isArray(data?.resultList?.result) ? data.resultList.result : [])
    .filter((p) => p && p.id && p.title)
    .map(slim);
  const week = items.filter((p) => {
    const t = Date.parse(`${p.firstPublicationDate}T00:00:00Z`);
    return Number.isFinite(t) && Date.now() - t < 7 * 864e5;
  }).length;
  results.set(`${tab.key}|${sortKey()}`, { items, total: Number(data?.hitCount) || 0, week });
}

async function loadCiting(p) {
  citing.set(p.id, 'loading');
  render();
  try {
    const res = await dash.fetch(
      `${API}/PPR/${encodeURIComponent(p.id)}/citations?format=json&pageSize=10`,
      { cache: 3600 },
    );
    if (!res.ok) throw new Error(`Europe PMC answered ${res.status}`);
    /** @type {any} */
    const data = await res.json();
    const found = Array.isArray(data?.citationList?.citation) ? data.citationList.citation : [];
    citing.set(
      p.id,
      found.map((c) => ({
        title: plain(c.title),
        by: short(c.authorString),
        year: Number(c.pubYear) || '',
      })),
    );
  } catch (err) {
    citing.set(p.id, err instanceof Error && !('code' in err) ? err.message : failure(err));
  }
  render();
}

function toggleSave(p) {
  if (saved.some((s) => s.id === p.id)) saved = saved.filter((s) => s.id !== p.id);
  else saved = [slim(p), ...saved].slice(0, MAX_SAVED);
  render();
  void persist();
}

function followAuthor(name) {
  const key = `author:${name}`;
  if (!authorTabs.some((t) => t.key === key)) {
    authorTabs = [
      ...authorTabs,
      { key, label: name, query: `AUTH:"${name.replace(/"/gu, '')}"` },
    ].slice(-2);
  }
  active = key;
  open = '';
  servers.clear();
  void refresh();
}

function details(p) {
  const box = el('div', 'more');
  if (p.abstract) box.append(el('p', '', p.abstract));
  const people = el('div', 'people');
  for (const name of names(p.authorString).slice(0, 8)) {
    const b = el('button', '', name);
    b.type = 'button';
    b.title = `Preprints by ${name}`;
    b.addEventListener('click', () => followAuthor(name));
    people.append(b);
  }
  if (people.children.length) box.append(people);
  const actions = el('div', 'actions');
  const openBtn = el('button', '', 'Open on Europe PMC');
  openBtn.type = 'button';
  openBtn.addEventListener('click', () => {
    void dash.openLink(`https://europepmc.org/article/PPR/${encodeURIComponent(p.id)}`);
  });
  const isSaved = saved.some((s) => s.id === p.id);
  const save = el('button', '', isSaved ? 'Saved' : 'Save');
  save.type = 'button';
  save.setAttribute('aria-pressed', String(isSaved));
  save.addEventListener('click', () => toggleSave(p));
  actions.append(openBtn, save);
  if (p.citedByCount > 0 && !citing.has(p.id)) {
    const cites = el('button', '', `Show citing papers (${p.citedByCount})`);
    cites.type = 'button';
    cites.addEventListener('click', () => void loadCiting(p));
    actions.append(cites);
  }
  box.append(actions);
  const c = citing.get(p.id);
  if (c === 'loading') box.append(el('p', '', 'Loading citing papers…'));
  else if (typeof c === 'string') box.append(el('p', '', c));
  else if (Array.isArray(c)) {
    const ul = el('ul', 'citing');
    for (const x of c) ul.append(el('li', '', [x.title, x.by, x.year].filter(Boolean).join(' · ')));
    box.append(ul);
  }
  return box;
}

function row(p) {
  const li = el('li');
  const head = el('button', 'head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(open === p.id));
  const meta = el('span', 'meta');
  if (p.server) meta.append(el('span', 'server', p.server));
  meta.append([short(p.authorString), ago(p.firstPublicationDate)].filter(Boolean).join(' · '));
  head.append(
    el('span', 'title', p.title),
    el('span', 'cites', p.citedByCount ? `${p.citedByCount} cites` : ''),
    meta,
  );
  head.addEventListener('click', () => {
    open = open === p.id ? '' : p.id;
    render();
  });
  li.append(head);
  if (open === p.id) li.append(details(p));
  return li;
}

function renderTabs() {
  const all = [...tabs, ...authorTabs, { key: 'saved', label: 'Saved', query: '' }];
  tabsEl.replaceChildren(
    ...all.map((t) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.key === active));
      b.append(t.key.startsWith('author:') ? `By ${t.label}` : t.label);
      const r = results.get(`${t.key}|${sortKey()}`);
      const badge =
        t.key === 'saved'
          ? String(saved.length)
          : r
            ? sortKey() === 'date'
              ? `${r.week} this week`
              : compact(r.total)
            : '';
      if (badge) b.append(el('span', 'new', badge));
      b.addEventListener('click', () => {
        active = t.key;
        open = '';
        servers.clear();
        if (t.key !== 'saved' && !results.has(`${t.key}|${sortKey()}`)) void refresh();
        else render();
      });
      return b;
    }),
  );
}

function render() {
  renderTabs();
  const source = active === 'saved' ? saved : (results.get(`${active}|${sortKey()}`)?.items ?? []);
  const counts = new Map();
  for (const p of source) if (p.server) counts.set(p.server, (counts.get(p.server) ?? 0) + 1);
  serversEl.replaceChildren(
    ...[...counts].map(([name, n]) => {
      const b = el('button', '', `${name} ${n}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(servers.has(name)));
      b.addEventListener('click', () => {
        if (servers.has(name)) servers.delete(name);
        else servers.add(name);
        render();
      });
      return b;
    }),
  );
  const shown = source.filter((p) => servers.size === 0 || servers.has(p.server));
  if (shown.length === 0) {
    const li = el(
      'li',
      'empty',
      active === 'saved'
        ? 'Nothing saved yet. Open a preprint and choose Save.'
        : 'No preprints to show.',
    );
    list.replaceChildren(li);
  } else list.replaceChildren(...shown.map(row));
}

async function refresh() {
  const wanted = [...tabs, ...authorTabs];
  // The active tab first, so it fills before the others.
  wanted.sort((a, b) => Number(b.key === active) - Number(a.key === active));
  status.textContent = 'Loading…';
  try {
    for (const tab of wanted) {
      await search(tab);
      render();
    }
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
  render();
}

function readProps(props) {
  const raw = Array.isArray(props.queries) ? props.queries : [];
  const clean = [...new Set(raw.map((q) => String(q).trim().slice(0, 200)).filter(Boolean))].slice(
    0,
    4,
  );
  tabs = (clean.length ? clean : ['single-cell sequencing']).map((q, i) => ({
    key: `q${i}:${q}`,
    label: q,
    query: q,
  }));
  if (
    !active ||
    (active !== 'saved' && !active.startsWith('author:') && !tabs.some((t) => t.key === active))
  )
    active = tabs[0].key;
  sortEl.value = props.sort === 'Most cited first' ? 'cited' : 'date';
}

sortEl.addEventListener('change', () => {
  open = '';
  void refresh();
});

async function start() {
  readProps(dash.props);
  try {
    const s = await dash.storage.get('saved');
    if (Array.isArray(s))
      saved = s
        .filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string')
        .map(slim);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(3600, refresh);
}

dash.onProps((props) => {
  readProps(props);
  void refresh();
});
void start();
