// A poetry reading room on PoetryDB's keyless API: the poem of the day (one call a day, kept in
// dash.storage), every poet and their poems, a search through titles and lines, a random poem by
// a poet, and favourites in dash.storage. Lists are fetched only when opened and cached an hour.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://poetrydb.org';
const SHORT = [4, 6, 8, 10, 12, 14, 16, 18, 20, 24];
const MAX_FAVS = 100;
let tab = 'poets';
let authors = [];
let poet = '';
let poems = [];
let results = [];
let favs = [];
let current = null;
let daily = null;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seed(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** PoetryDB answers "not found" as a 200 with { status: 404 }; both come back as []. */
async function get(path, cache = 3600) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  /** @type {any} */
  const data = await res.json();
  return data;
}

function failText(err) {
  return err?.status
    ? `PoetryDB answered ${String(err.status)} — try again later.`
    : `Could not reach PoetryDB (${String(err?.code ?? 'error')}).`;
}

function enc(text) {
  return encodeURIComponent(String(text).replace(/;/gu, ' '));
}

function slim(p) {
  return {
    title: String(p?.title || 'Untitled'),
    author: String(p?.author ?? ''),
    lines: Array.isArray(p?.lines) ? p.lines.map((l) => String(l)).slice(0, 2000) : [],
  };
}

function isFav(p) {
  return Boolean(p) && favs.some((f) => f.title === p.title && f.author === p.author);
}

function read(p, label) {
  current = p;
  $('label').textContent = label;
  $('title').textContent = p.title;
  $('author').textContent = p.author;
  const stanzas = [];
  let cur = [];
  for (const line of p.lines) {
    if (line.trim() === '') {
      if (cur.length) stanzas.push(cur);
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) stanzas.push(cur);
  $('lines').replaceChildren(
    ...stanzas.map((st) => {
      const para = el('p');
      st.forEach((line, i) => {
        if (i) para.append(el('br'));
        para.append(document.createTextNode(line));
      });
      return para;
    }),
  );
  $('lines').scrollTop = 0;
  $('count').textContent = `${String(p.lines.filter((l) => l.trim()).length)} lines`;
  $('fav').hidden = false;
  $('another').hidden = !p.author;
  favButton();
}

function favButton() {
  const on = isFav(current);
  $('fav').setAttribute('aria-pressed', String(on));
  $('fav').textContent = on ? '♥ Kept' : '♡ Keep';
}

async function open(author, title) {
  try {
    const data = await get(`/author,title/${enc(author)};${enc(title)}:abs`);
    const p = Array.isArray(data) ? data[0] : null;
    if (!p) return say('This poem could not be found.');
    say('');
    read(slim(p), author);
  } catch (err) {
    say(failText(err));
  }
}

function poemRow(p, sub) {
  const li = el('li');
  const b = el('button', 'row');
  b.type = 'button';
  b.setAttribute(
    'aria-pressed',
    String(current?.title === p.title && current?.author === p.author),
  );
  b.append(el('span', 'name', String(p.title || 'Untitled')), el('span', 'sub', sub));
  b.addEventListener('click', () => void open(String(p.author ?? poet), String(p.title)));
  li.append(b);
  return li;
}

function renderList() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
  $('favs-tab').textContent = `Favourites · ${String(favs.length)}`;
  $('find').hidden = tab === 'favs';
  const filter = String($('q').value).trim().toLowerCase();
  if (tab === 'favs') {
    $('crumb').textContent = favs.length ? 'Your kept poems' : '';
    $('list').replaceChildren(
      ...(favs.length
        ? favs.map((f) => poemRow(f, f.author))
        : [el('li', 'empty', 'Press Keep on a poem to save it here.')]),
    );
    return;
  }
  if (tab === 'search') {
    $('q').placeholder = 'Words in titles or lines';
    $('q').setAttribute('aria-label', 'Search words');
    $('crumb').textContent = results.length ? `${String(results.length)} poems` : '';
    $('list').replaceChildren(
      ...results
        .slice(0, 100)
        .map((p) => poemRow(p, `${String(p.author ?? '')} · ${String(p.linecount ?? '?')} lines`)),
    );
    return;
  }
  $('q').placeholder = poet ? `Filter ${poet}'s poems` : 'Filter poets';
  $('q').setAttribute('aria-label', poet ? 'Filter poems' : 'Filter poets');
  if (poet) {
    const back = el('li');
    const b = el('button', 'row back', '‹ All poets');
    b.type = 'button';
    b.addEventListener('click', () => {
      poet = '';
      $('q').value = '';
      renderList();
    });
    back.append(b);
    $('crumb').textContent = `${poet} · ${String(poems.length)} poems`;
    $('list').replaceChildren(
      back,
      ...poems
        .filter((p) => !filter || String(p.title).toLowerCase().includes(filter))
        .map((p) => poemRow({ ...p, author: poet }, `${String(p.linecount ?? '?')} lines`)),
    );
    return;
  }
  $('crumb').textContent = authors.length ? `${String(authors.length)} poets` : 'Loading poets…';
  $('list').replaceChildren(
    ...authors
      .filter((a) => !filter || a.toLowerCase().includes(filter))
      .map((a) => {
        const li = el('li');
        const b = el('button', 'row', a);
        b.type = 'button';
        b.addEventListener('click', () => void openPoet(a));
        li.append(b);
        return li;
      }),
  );
}

async function openPoet(name) {
  tab = 'poets';
  poet = name;
  poems = [];
  $('q').value = '';
  renderList();
  try {
    const data = await get(`/author/${enc(name)}:abs/title,linecount`);
    if (poet !== name) return;
    poems = Array.isArray(data) ? data : [];
    say('');
    renderList();
  } catch (err) {
    say(failText(err));
  }
}

async function loadAuthors() {
  try {
    const data = await get('/author');
    authors = Array.isArray(data?.authors) ? data.authors.map((a) => String(a)) : [];
    renderList();
  } catch (err) {
    say(failText(err));
  }
}

async function search() {
  const q = String($('q').value).trim();
  if (q.length < 3) {
    results = [];
    renderList();
    return say('Type at least three letters.');
  }
  try {
    const data = await get(`/title,lines/${enc(q)}/author,title,linecount`);
    results = Array.isArray(data) ? data : [];
    say(results.length ? '' : `No poem has “${q}” in its title or lines.`);
    renderList();
  } catch (err) {
    say(failText(err));
  }
}

async function poemOfTheDay() {
  const day = today();
  /** @type {any} */
  const kept = await dash.storage.get('daily').catch(() => undefined);
  if (kept?.day === day && Array.isArray(kept.poem?.lines)) {
    daily = kept.poem;
    return read(daily, 'Poem of the day');
  }
  try {
    const n = SHORT[seed(day) % SHORT.length];
    const data = await get(`/linecount,random/${String(n)};1`, 300);
    const p = Array.isArray(data) ? data[0] : null;
    if (!p) return say('No poem of the day yet. Trying again later.');
    daily = slim(p);
    read(daily, 'Poem of the day');
    await dash.storage.set('daily', { day, poem: daily }).catch(() => undefined);
  } catch (err) {
    say(failText(err));
  }
}

async function another() {
  if (!current?.author) return;
  try {
    const data = await get(`/author,random/${enc(current.author)};1`, 0);
    const p = Array.isArray(data) ? data[0] : null;
    if (p) read(slim(p), current.author);
  } catch (err) {
    say(failText(err));
  }
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    $('q').value = '';
    say('');
    renderList();
    if (tab === 'poets' && authors.length === 0) void loadAuthors();
  });
$('find').addEventListener('submit', (e) => {
  e.preventDefault();
  if (tab === 'search') void search();
});
$('q').addEventListener('input', () => {
  if (tab === 'poets') renderList();
});
$('author').addEventListener('click', () => {
  if (current?.author) void openPoet(current.author);
});
$('another').addEventListener('click', () => void another());
$('today').addEventListener('click', () => {
  if (daily) read(daily, 'Poem of the day');
  else void poemOfTheDay();
});
$('fav').addEventListener('click', async () => {
  if (!current) return;
  favs = isFav(current)
    ? favs.filter((f) => !(f.title === current.title && f.author === current.author))
    : [{ title: current.title, author: current.author }, ...favs].slice(0, MAX_FAVS);
  favButton();
  renderList();
  await dash.storage
    .set('favs', favs)
    .catch((err) => say(`Not saved (${String(err?.code ?? 'error')}).`));
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('favs');
    if (Array.isArray(saved))
      favs = saved
        .filter((f) => f && typeof f.title === 'string')
        .map((f) => ({ title: String(f.title), author: String(f.author ?? '') }));
  } catch {
    // no favourites yet
  }
  renderList();
  dash.refresh(3600, async () => {
    if (!daily || current === daily) await poemOfTheDay();
    if (authors.length === 0) await loadAuthors();
  });
}

void start();
