// Every kind of related word Wordnik has for a word (relatedWords), plus its syllables
// (hyphenation), with filters and a saved list kept in dash.storage. Uses your own Wordnik key;
// it calls out when it opens and for each word you look up. Nothing is cached: Wordnik's Basic
// plan allows no caching, and the word links to its page on Wordnik (OQ-166).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KINDS = {
  rhyme: 'Rhymes',
  synonym: 'Synonyms',
  antonym: 'Antonyms',
  'same-context': 'Used alike',
  hypernym: 'Broader',
  hyponym: 'Narrower',
  equivalent: 'Equivalent',
  'etymologically-related-term': 'Same root',
  'related-word': 'Related',
};
const API = 'https://api.wordnik.com/v4/word.json/';
const KEY = 'api_key={{secrets.WORDNIK_API_KEY}}';
let kind = 'rhyme';
let found = {};
let current = '';
let saved = [];
let collecting = false;

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function problem(res) {
  if (res.status === 401) return 'Wordnik answered 401: check the API key.';
  if (res.status === 429) return 'Too many requests to Wordnik; wait a minute.';
  return `Wordnik answered ${res.status}.`;
}

async function syllables(word) {
  $('syllables').textContent = '';
  const res = await dash.fetch(`${API}${encodeURIComponent(word)}/hyphenation?limit=20&${KEY}`);
  if (!res.ok) return;
  /** @type {any} */
  const parts = await res.json();
  const list = (Array.isArray(parts) ? parts : [])
    .filter((p) => typeof p?.text === 'string')
    .sort((a, b) => Number(a.seq) - Number(b.seq));
  if (list.length === 0 || current !== word) return;
  const n = list.length;
  $('syllables').textContent =
    `${list.map((p) => p.text).join('·')} · ${n} syllable${n === 1 ? '' : 's'}`;
}

async function find(raw) {
  const word = String(raw ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 40);
  if (word === '') return say('Type a word.');
  current = word;
  $('q').value = word;
  $('word').textContent = word;
  $('word').href = `https://www.wordnik.com/words/${encodeURIComponent(word)}`;
  $('word').title = `“${word}” on Wordnik`;
  say('Looking…');
  const per = Math.min(100, Math.max(5, Math.round(Number(dash.props.perKind) || 40)));
  try {
    const res = await dash.fetch(
      `${API}${encodeURIComponent(word)}/relatedWords?useCanonical=false&limitPerRelationshipType=${per}&${KEY}`,
    );
    if (!res.ok && res.status !== 404) return say(problem(res), 'bad');
    /** @type {any} */
    const data = res.ok ? await res.json() : [];
    found = {};
    for (const group of Array.isArray(data) ? data : []) {
      const type = String(group?.relationshipType ?? '');
      if (!(type in KINDS) || !Array.isArray(group.words)) continue;
      const words = group.words.map(String).filter((w) => w.toLowerCase() !== word);
      found[type] = [...new Set([...(found[type] ?? []), ...words])];
    }
    if (!found[kind]?.length) kind = Object.keys(KINDS).find((k) => found[k]?.length) ?? 'rhyme';
    render();
    await syllables(word);
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your Wordnik API key in the settings.'
        : 'Could not reach Wordnik.',
      'bad',
    );
    dash.log('Wordnik call failed:', err.code ?? err);
  }
}

function filtered() {
  const starts = $('starts').value.trim().toLowerCase();
  const [min, max] = String($('length').value).split('-').map(Number);
  return (found[kind] ?? []).filter((w) => {
    const letters = w.replace(/[^a-z]/giu, '').length;
    return w.toLowerCase().startsWith(starts) && letters >= min && letters <= max;
  });
}

function chip(word, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = word;
  b.title = label;
  if (saved.includes(word)) b.className = 'kept';
  b.addEventListener('click', onClick);
  return b;
}

function render() {
  $('kinds').replaceChildren(
    ...Object.entries(KINDS).map(([k, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(k === kind));
      const n = found[k]?.length ?? 0;
      b.textContent = `${label} · ${n}`;
      b.disabled = n === 0;
      b.addEventListener('click', () => {
        kind = k;
        render();
      });
      return b;
    }),
  );
  const list = filtered();
  $('words').replaceChildren(
    ...list.map((w) =>
      chip(
        w,
        () => (collecting ? toggleSaved(w) : void find(w)),
        collecting ? `Save “${w}”` : `Look up “${w}”`,
      ),
    ),
  );
  const total = found[kind]?.length ?? 0;
  say(
    total === 0
      ? `Wordnik has no ${KINDS[kind].toLowerCase()} for “${current}”.`
      : `${list.length} of ${total} ${KINDS[kind].toLowerCase()} · ${collecting ? 'click to save' : 'click to look up'}`,
  );
  renderSaved();
}

function renderSaved() {
  $('saved-title').textContent = `Saved · ${saved.length}`;
  $('saved').replaceChildren(...saved.map((w) => chip(w, () => toggleSaved(w), `Remove “${w}”`)));
  if (saved.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted hint';
    p.textContent = 'Turn on Collect, then click words to keep them here.';
    $('saved').append(p);
  }
}

function toggleSaved(word) {
  saved = saved.includes(word) ? saved.filter((w) => w !== word) : [...saved, word].slice(-200);
  dash.storage.set('saved', saved).catch((err) => dash.log('not saved:', err.code ?? err));
  render();
}

let clearTimer = 0;
$('clear').addEventListener('click', () => {
  if (saved.length === 0) return;
  // Ask once in the pane before throwing the list away.
  if ($('clear').textContent !== 'Sure?') {
    $('clear').textContent = 'Sure?';
    clearTimer = setTimeout(() => ($('clear').textContent = 'Clear'), 3000);
    return;
  }
  clearTimeout(clearTimer);
  $('clear').textContent = 'Clear';
  saved = [];
  dash.storage.set('saved', saved).catch(() => undefined);
  render();
});
$('collect').addEventListener('click', () => {
  collecting = !collecting;
  $('collect').setAttribute('aria-pressed', String(collecting));
  render();
});
$('starts').addEventListener('input', render);
$('length').addEventListener('change', render);
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  void find($('q').value);
});

const stored = await dash.storage.get('saved').catch(() => undefined);
saved = (Array.isArray(stored) ? stored : []).filter((w) => typeof w === 'string').slice(-200);
renderSaved();
find(dash.props.word);
dash.onProps((props) => find(props.word));
