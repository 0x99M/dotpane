// Readwise Reader triage: Inbox, Later and Shortlist side by side as tabs, a filter by type, a
// bar of what kinds of documents wait, and buttons that move a document (PATCH /update/<id>/).
// The three lists reload every 10 minutes; moves update the pane without reading again.
const API = 'https://readwise.io/api/v3';
const HEADERS = { authorization: 'Token {{secrets.READWISE_TOKEN}}' };
const PLACES = [
  ['new', 'Inbox'],
  ['later', 'Later'],
  ['shortlist', 'Shortlist'],
];
const MOVES = {
  new: [
    ['later', 'Later'],
    ['archive', 'Archive'],
  ],
  later: [
    ['new', 'Inbox'],
    ['archive', 'Archive'],
  ],
  shortlist: [
    ['later', 'Later'],
    ['archive', 'Archive'],
  ],
};
const SHADES = [
  '#1a1c1f',
  '#c9f24d',
  '#555d6a',
  '#e3f7a8',
  '#3f5800',
  '#a8b0bc',
  '#7d8f2a',
  '#d5d9df',
];
const SKIP = new Set(['highlight', 'note']);

const msg = document.getElementById('msg');
const list = document.getElementById('list');
const mix = document.getElementById('mix');
const legend = document.getElementById('legend');
const tabBar = document.getElementById('tabs');
const category = /** @type {HTMLSelectElement} */ (document.getElementById('category'));

/** @type {Record<string, { count: number, docs: any[] }>} */
let lists = {};
let place = 'new';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: init.body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Readwise did not accept the token. Check it in settings.');
  if (res.status === 429) throw new Error('Readwise is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Readwise answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function why(err) {
  dash.log('Readwise call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Readwise token in settings.';
  return err.code ? `Could not reach Readwise (${String(err.code)}).` : String(err.message);
}

async function move(doc, to, label, row) {
  for (const b of row.querySelectorAll('button')) b.disabled = true;
  try {
    await call(`/update/${encodeURIComponent(String(doc.id))}/`, {
      method: 'PATCH',
      body: JSON.stringify({ location: to }),
    });
    const from = lists[place];
    from.docs = from.docs.filter((d) => d !== doc);
    from.count = Math.max(from.count - 1, 0);
    if (lists[to]) {
      lists[to].count += 1;
      lists[to].docs.unshift({ ...doc, location: to });
    }
    show(`Moved “${String(doc.title ?? 'document')}” to ${label}.`);
    render();
  } catch (err) {
    for (const b of row.querySelectorAll('button')) b.disabled = false;
    show(why(err));
  }
}

function docRow(d) {
  const li = el('li');
  const progress = Math.min(Math.max(Number(d.reading_progress) || 0, 0), 1);
  const dot = el('span', 'dot');
  if (progress > 0) dot.classList.add('started');
  const actions = el('span', 'actions');
  for (const [to, label] of MOVES[place] ?? []) {
    const b = el('button', 'act', label);
    b.type = 'button';
    b.setAttribute('aria-label', `Move ${String(d.title ?? 'document')} to ${label}`);
    b.addEventListener('click', () => void move(d, to, label, li));
    actions.append(b);
  }
  const bits = [
    String(d.site_name ?? d.author ?? ''),
    String(d.category ?? ''),
    String(d.reading_time ?? ''),
  ];
  if (progress > 0) bits.push(`${Math.round(progress * 100)}% read`);
  li.append(
    dot,
    el('span', 'name', String(d.title ?? '') || 'Untitled'),
    actions,
    el('span', 'sub', bits.filter(Boolean).join(' · ')),
  );
  return li;
}

function renderMix(docs) {
  const by = new Map();
  for (const d of docs)
    by.set(String(d.category ?? 'other'), (by.get(String(d.category ?? 'other')) ?? 0) + 1);
  const parts = [...by.entries()].sort((a, b) => b[1] - a[1]);
  mix.setAttribute(
    'aria-label',
    `By type: ${parts.map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`,
  );
  mix.replaceChildren(
    ...parts.map(([, n], i) => {
      const s = el('span');
      s.style.flexGrow = String(n);
      s.style.background = SHADES[i % SHADES.length];
      return s;
    }),
  );
  legend.replaceChildren(
    ...parts.map(([k, n], i) => {
      const item = el('span', 'key');
      const sw = el('span', 'swatch');
      sw.style.background = SHADES[i % SHADES.length];
      item.append(sw, `${k} ${n}`);
      return item;
    }),
  );
}

function render() {
  tabBar.replaceChildren(
    ...PLACES.map(([key, label]) => {
      const b = el('button', '', `${label} ${lists[key]?.count ?? 0}`);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(key === place));
      b.addEventListener('click', () => {
        place = key;
        msg.hidden = true;
        render();
      });
      return b;
    }),
  );
  const docs = lists[place]?.docs ?? [];
  renderMix(docs);
  list.replaceChildren(...docs.map(docRow));
  if (docs.length === 0)
    show(place === 'new' ? 'Inbox zero. Nothing new to read.' : 'Nothing here.');
}

async function load() {
  msg.hidden = true;
  const cat = category.value ? `&category=${encodeURIComponent(category.value)}` : '';
  try {
    const answers = await Promise.all(
      PLACES.map(([key]) => call(`/list/?location=${key}&limit=50${cat}`)),
    );
    lists = {};
    PLACES.forEach(([key], i) => {
      const a = answers[i];
      lists[key] = {
        count: Number(a.count) || 0,
        docs: (Array.isArray(a.results) ? a.results : []).filter(
          (d) => d && !SKIP.has(d.category) && !d.parent_id,
        ),
      };
    });
    render();
  } catch (err) {
    show(why(err));
  }
}

const startType = (v) => (v === 'all' || v === undefined ? '' : String(v));
category.value = startType(dash.props.category);
category.addEventListener('change', () => void load());
dash.refresh(600, load);
dash.onProps((props) => {
  category.value = startType(props.category);
  void load();
});
