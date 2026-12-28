// Several PubMed searches through NCBI's keyless E-utilities, once an hour: one esearch per search
// and one esummary for all of them, one call at a time (NCBI allows 3 a second). Unseen records
// are marked New (seen IDs live in storage); abstracts are fetched on demand with efetch.
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const MAX_SAVED = 100;
const REVIEW = ['Review', 'Systematic Review', 'Meta-Analysis'];

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs');
const list = $('list');
const status = $('status');

let queries = [];
let active = '';
let open = '';
const filters = new Set();
/** @type {Map<string, { ids: string[], total: number }>} */
const found = new Map();
/** @type {Map<string, any>} */
const records = new Map();
const abstracts = new Map();
/** @type {Record<string, string[]>} */
let seen = {};
let saved = [];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'PubMed took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

let last = 0;
async function call(path, json = true) {
  // One call at a time, at least 350 ms apart, to stay inside NCBI's 3 requests a second.
  const wait = last + 350 - Date.now();
  if (wait > 0) await pause(wait);
  last = Date.now();
  const res = await dash.fetch(`${EUTILS}${path}`, { cache: 3600 });
  if (res.status === 429) throw new Error('PubMed is busy, retrying next hour');
  if (!res.ok) throw new Error(`PubMed answered ${res.status}`);
  return json ? res.json() : res.text();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = String(text);
  return e;
}

async function persist(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log(`could not save ${key}:`, err.code ?? err);
  }
}

function slim(r) {
  const types = (Array.isArray(r.pubtype) ? r.pubtype : Array.isArray(r.types) ? r.types : []).map(
    String,
  );
  const ids = Array.isArray(r.articleids) ? r.articleids : [];
  return {
    uid: String(r.uid ?? ''),
    title: String(r.title ?? '')
      .replace(/<[^>]*>/gu, '')
      .slice(0, 400),
    source: String(r.source ?? '').slice(0, 120),
    pubdate: String(r.pubdate ?? '').slice(0, 40),
    authors: (Array.isArray(r.authors) ? r.authors : [])
      .map((a) => String(a?.name ?? a ?? ''))
      .filter(Boolean)
      .slice(0, 12),
    types: types.slice(0, 8),
    free: Boolean(r.free) || ids.some((x) => x?.idtype === 'pmc'),
  };
}

function isNew(q, id) {
  return Array.isArray(seen[q]) && !seen[q].includes(id);
}

function keep(r) {
  if (filters.has('review') && !r.types.some((t) => REVIEW.includes(t))) return false;
  if (filters.has('trial') && !r.types.some((t) => /Clinical Trial|Controlled Trial/u.test(t)))
    return false;
  if (filters.has('free') && !r.free) return false;
  return true;
}

async function loadAbstract(r) {
  abstracts.set(r.uid, 'Loading the abstract…');
  render();
  try {
    const xml = String(
      await call(`/efetch.fcgi?db=pubmed&retmode=xml&id=${encodeURIComponent(r.uid)}`, false),
    );
    const doc = new DOMParser().parseFromString(
      xml.replace(/^\s*<\?xml[^>]*\?>/u, '').replace(/<!DOCTYPE[^>]*>/u, ''),
      'application/xml',
    );
    const parts = [...doc.getElementsByTagName('AbstractText')].map((p) => ({
      label: String(p.getAttribute('Label') ?? ''),
      text: String(p.textContent ?? '')
        .replace(/\s+/gu, ' ')
        .trim(),
    }));
    abstracts.set(r.uid, parts.length ? parts : 'This record has no abstract.');
  } catch (err) {
    abstracts.set(r.uid, failure(err));
  }
  render();
}

function toggleSave(r) {
  if (saved.some((s) => s.uid === r.uid)) saved = saved.filter((s) => s.uid !== r.uid);
  else saved = [r, ...saved].slice(0, MAX_SAVED);
  render();
  void persist('saved', saved);
}

function details(r) {
  const box = el('div', 'more');
  if (r.authors.length) box.append(el('p', '', r.authors.join(', ')));
  const a = abstracts.get(r.uid);
  if (typeof a === 'string') box.append(el('p', '', a));
  else if (Array.isArray(a))
    for (const part of a) {
      const p = el('p');
      if (part.label) p.append(el('b', '', `${part.label}. `));
      p.append(part.text);
      box.append(p);
    }
  const actions = el('div', 'actions');
  if (a === undefined) {
    const read = el('button', '', 'Read abstract');
    read.type = 'button';
    read.addEventListener('click', () => void loadAbstract(r));
    actions.append(read);
  }
  const isSaved = saved.some((s) => s.uid === r.uid);
  const save = el('button', '', isSaved ? 'Saved' : 'Save');
  save.type = 'button';
  save.setAttribute('aria-pressed', String(isSaved));
  save.addEventListener('click', () => toggleSave(r));
  const go = el('button', '', 'Open on PubMed');
  go.type = 'button';
  go.addEventListener('click', () => {
    void dash.openLink(`https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(r.uid)}/`);
  });
  actions.append(save, go);
  box.append(actions);
  return box;
}

function row(r, q) {
  const li = el('li');
  const head = el('button', 'head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(open === r.uid));
  const meta = el('span', 'meta');
  if (q && isNew(q, r.uid)) meta.append(el('span', 'new', 'New'));
  const type = r.types.find((t) => REVIEW.includes(t) || /Trial/u.test(t));
  if (type) meta.append(el('span', 'badge', type));
  if (r.free) meta.append(el('span', 'badge', 'Free text'));
  const by = r.authors.slice(0, 2).join(', ') + (r.authors.length > 2 ? ' et al.' : '');
  meta.append([r.source, by].filter(Boolean).join(' · '));
  head.append(el('span', 'title', r.title), el('span', 'date', r.pubdate), meta);
  head.addEventListener('click', () => {
    open = open === r.uid ? '' : r.uid;
    render();
  });
  li.append(head);
  if (open === r.uid) li.append(details(r));
  return li;
}

function renderTabs() {
  const all = [...queries.map((q) => ({ key: q, label: q })), { key: 'saved', label: 'Saved' }];
  tabsEl.replaceChildren(
    ...all.map((t) => {
      const b = el('button', '', t.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.key === active));
      const fresh =
        t.key === 'saved'
          ? 0
          : (found.get(t.key)?.ids ?? []).filter((id) => isNew(t.key, id)).length;
      if (fresh) b.append(el('span', 'count', `${fresh} new`));
      b.addEventListener('click', () => {
        active = t.key;
        open = '';
        render();
      });
      return b;
    }),
  );
}

function render() {
  renderTabs();
  document
    .querySelectorAll('[data-filter]')
    .forEach((b) =>
      b.setAttribute('aria-pressed', String(filters.has(b.getAttribute('data-filter')))),
    );
  const q = active === 'saved' ? '' : active;
  const source = q ? (found.get(q)?.ids ?? []).map((id) => records.get(id)).filter(Boolean) : saved;
  $('total').textContent =
    q && found.has(q) ? `${(found.get(q)?.total ?? 0).toLocaleString()} records` : '';
  $('seen').hidden = !q;
  const shown = source.filter(keep);
  if (shown.length) list.replaceChildren(...shown.map((r) => row(r, q)));
  else
    list.replaceChildren(
      el(
        'li',
        'empty',
        q && !found.has(q)
          ? 'Loading…'
          : q
            ? 'No records match.'
            : 'Nothing saved yet. Open a record and choose Save.',
      ),
    );
}

async function search(q) {
  /** @type {any} */
  const data = await call(
    `/esearch.fcgi?db=pubmed&retmode=json&retmax=20&term=${encodeURIComponent(q)}`,
  );
  const ids = (data?.esearchresult?.idlist ?? []).map(String).filter((id) => /^\d+$/u.test(id));
  found.set(q, { ids, total: Number(data?.esearchresult?.count) || 0 });
  return ids;
}

async function summaries(ids) {
  const missing = [...new Set(ids)].filter((id) => !records.has(id));
  if (missing.length === 0) return;
  /** @type {any} */
  const data = await call(`/esummary.fcgi?db=pubmed&retmode=json&id=${missing.join(',')}`);
  for (const id of missing) if (data?.result?.[id]?.title) records.set(id, slim(data.result[id]));
}

async function load() {
  status.textContent = 'Loading…';
  try {
    records.clear();
    // The open tab first, so it fills before the others.
    const order = [...queries].sort((a, b) => Number(b === active) - Number(a === active));
    const first = await search(order[0]);
    await summaries(first);
    render();
    const rest = [];
    for (const q of order.slice(1)) rest.push(...(await search(q)));
    await summaries(rest);
    let changed = false;
    for (const q of queries)
      if (!Array.isArray(seen[q])) {
        // A new search starts with everything seen; later arrivals get the New mark.
        seen[q] = found.get(q)?.ids ?? [];
        changed = true;
      }
    if (changed) void persist('seen', seen);
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
  render();
}

function readProps(props) {
  const raw = Array.isArray(props.queries) ? props.queries : [];
  queries = [...new Set(raw.map((q) => String(q).trim().slice(0, 300)).filter(Boolean))].slice(
    0,
    4,
  );
  if (queries.length === 0) queries = ['CRISPR gene therapy'];
  if (active !== 'saved' && !queries.includes(active)) active = queries[0];
  seen = Object.fromEntries(Object.entries(seen).filter(([q]) => queries.includes(q)));
}

document.querySelectorAll('[data-filter]').forEach((b) =>
  b.addEventListener('click', () => {
    const f = String(b.getAttribute('data-filter'));
    if (filters.has(f)) filters.delete(f);
    else filters.add(f);
    render();
  }),
);
$('seen').addEventListener('click', () => {
  if (active === 'saved') return;
  seen[active] = [...new Set([...(found.get(active)?.ids ?? []), ...(seen[active] ?? [])])].slice(
    0,
    200,
  );
  render();
  void persist('seen', seen);
});

async function start() {
  try {
    const [s, v] = await Promise.all([dash.storage.get('saved'), dash.storage.get('seen')]);
    if (Array.isArray(s))
      saved = s
        .filter((r) => r && typeof r.uid === 'string' && typeof r.title === 'string')
        .map(slim);
    if (v && typeof v === 'object' && !Array.isArray(v))
      for (const [q, ids] of Object.entries(v))
        if (Array.isArray(ids)) seen[q] = ids.map(String).slice(0, 200);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  readProps(dash.props);
  render();
  dash.refresh(3600, load);
}

dash.onProps((props) => {
  readProps(props);
  void load();
});
void start();
