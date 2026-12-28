// A Wiktionary explorer (keyless REST API): meanings with examples in English or all languages,
// linked words to follow, a back button, saved words and lookup history in dash.storage. It calls
// out when it opens and for each word you look up; answers are cached for an hour.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const parser = new DOMParser();
let saved = [];
let history = [];
let trail = [];
let current = '';

/** Parse a Wiktionary HTML fragment inertly; return its text and the words it links to. */
function parse(html) {
  const doc = parser.parseFromString(String(html ?? ''), 'text/html');
  const links = [...doc.querySelectorAll('a[title]')]
    .map((a) => String(a.getAttribute('title') ?? ''))
    .filter((t) => t !== '' && !t.includes(':'));
  return { text: doc.body.textContent.replace(/\s+/gu, ' ').trim(), links };
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

const save = (key, value) =>
  dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));

async function fetchWord(word) {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.replaceAll(' ', '_'))}`;
  return dash.fetch(url, { headers: { accept: 'application/json' }, cache: 3600 });
}

async function lookup(raw, push = true) {
  const word = String(raw ?? '')
    .trim()
    .slice(0, 60);
  if (word === '') return say('Type a word to look up.');
  if (push && current && current !== word) trail = [...trail, current].slice(-20);
  current = word;
  $('back').disabled = trail.length === 0;
  $('word').textContent = word;
  $('q').value = word;
  markStar();
  tab('meanings');
  say('Looking up…');
  try {
    let res = await fetchWord(word);
    if (res.status === 404 && word !== word.toLowerCase())
      res = await fetchWord(word.toLowerCase());
    if (res.status === 404) {
      $('view-meanings').replaceChildren();
      return say(`Wiktionary has no entry for “${word}”.`);
    }
    if (!res.ok) return say(`Wiktionary answered ${res.status}.`, 'bad');
    /** @type {any} */
    const data = await res.json();
    const count = render(data ?? {});
    say(count ? `${count} meanings · from Wiktionary (CC BY-SA)` : `No meanings for “${word}”.`);
    history = [{ word, at: Date.now() }, ...history.filter((h) => h.word !== word)].slice(0, 30);
    void save('history', history);
    renderList('history');
  } catch (err) {
    say('Could not reach Wiktionary.', 'bad');
    dash.log('Wiktionary call failed:', err.code ?? err);
  }
}

function chip(word) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link';
  b.textContent = word;
  b.addEventListener('click', () => void lookup(word));
  return b;
}

function render(data) {
  const all = dash.props.languages === 'All languages';
  const withExamples = dash.props.examples !== false;
  const keys = Object.keys(data).filter((k) => Array.isArray(data[k]) && (all || k === 'en'));
  keys.sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b)));
  const box = $('view-meanings');
  box.replaceChildren();
  let count = 0;
  const related = new Set();
  for (const key of keys) {
    for (const s of data[key]) {
      const defs = (Array.isArray(s?.definitions) ? s.definitions : [])
        .map((d) => {
          const def = parse(d?.definition);
          def.links.forEach((l) => related.add(l));
          const ex = Array.isArray(d?.examples) ? d.examples : [];
          return { text: def.text, examples: ex.map((e) => parse(e).text).filter(Boolean) };
        })
        .filter((d) => d.text !== '');
      if (defs.length === 0) continue;
      const section = document.createElement('section');
      const h = document.createElement('h3');
      h.textContent = String(s.partOfSpeech ?? 'Meaning');
      if (all) {
        const lang = document.createElement('span');
        lang.className = 'chip';
        lang.textContent = String(s.language ?? key);
        h.append(' ', lang);
      }
      const ol = document.createElement('ol');
      for (const d of defs) {
        const li = document.createElement('li');
        li.textContent = d.text;
        if (withExamples)
          for (const e of d.examples.slice(0, 2)) {
            const q = document.createElement('q');
            q.textContent = e;
            li.append(q);
          }
        ol.append(li);
        count += 1;
      }
      section.append(h, ol);
      box.append(section);
    }
  }
  related.delete(current);
  if (related.size > 0) {
    const h = document.createElement('h3');
    h.textContent = 'Linked words';
    const row = document.createElement('div');
    row.className = 'links';
    row.append(...[...related].slice(0, 24).map(chip));
    box.append(h, row);
  }
  return count;
}

function renderList(which) {
  const box = $(`view-${which}`);
  const items = which === 'saved' ? saved.map((word) => ({ word, at: 0 })) : history;
  box.replaceChildren();
  $(`tab-${which}`).textContent = `${which === 'saved' ? 'Saved' : 'History'} · ${items.length}`;
  if (items.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent =
      which === 'saved'
        ? 'Press ☆ next to a word to keep it here.'
        : 'Words you look up appear here.';
    box.append(p);
    return;
  }
  const ul = document.createElement('ul');
  ul.className = 'list';
  for (const item of items) {
    const li = document.createElement('li');
    li.append(chip(item.word));
    if (item.at) {
      const t = document.createElement('span');
      t.className = 'muted';
      t.textContent = new Date(item.at).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      li.append(t);
    }
    ul.append(li);
  }
  box.append(ul);
}

function markStar() {
  const on = saved.includes(current);
  $('star').textContent = on ? '★' : '☆';
  $('star').setAttribute('aria-pressed', String(on));
  $('star').setAttribute('aria-label', on ? 'Remove from saved' : 'Save word');
}

function tab(which) {
  for (const v of ['meanings', 'saved', 'history']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  void lookup($('q').value);
});
$('back').addEventListener('click', () => {
  const prev = trail.pop();
  if (prev) void lookup(prev, false);
});
$('star').addEventListener('click', () => {
  if (!current) return;
  saved = saved.includes(current)
    ? saved.filter((w) => w !== current)
    : [current, ...saved].slice(0, 100);
  void save('saved', saved);
  markStar();
  renderList('saved');
});
for (const v of ['meanings', 'saved', 'history'])
  $(`tab-${v}`).addEventListener('click', () => tab(v));

const words = (v) => (Array.isArray(v) ? v.filter((w) => typeof w === 'string') : []);
saved = words(await dash.storage.get('saved').catch(() => undefined)).slice(0, 100);
const h = /** @type {any} */ (await dash.storage.get('history').catch(() => undefined));
history = (Array.isArray(h) ? h : [])
  .filter((x) => typeof x?.word === 'string' && Number.isFinite(x.at))
  .slice(0, 30);
renderList('saved');
renderList('history');

lookup(dash.props.word, false);
dash.onProps((props) => lookup(props.word, false));
