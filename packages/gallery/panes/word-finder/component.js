// Finds rhymes and synonyms for a word in Wordnik's word graph (relatedWords), with your own
// Wordnik key. It calls out when it opens and for each word you look up. Nothing is cached:
// Wordnik's Basic plan allows no caching, and the word links to its page on Wordnik (OQ-166).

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
let kind = 'rhyme';
let found = { rhyme: [], synonym: [] };
let current = '';

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

async function find(raw) {
  const word = String(raw ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 40);
  if (word === '') return say('Type a word.');
  current = word;
  $('q').value = word;
  say('Looking…');
  try {
    const res = await dash.fetch(
      `https://api.wordnik.com/v4/word.json/${encodeURIComponent(word)}/relatedWords?useCanonical=false&limitPerRelationshipType=60&api_key={{secrets.WORDNIK_API_KEY}}`,
    );
    if (res.status === 401) return say('Wordnik answered 401: check the API key.', 'bad');
    if (res.status === 429) return say('Too many requests to Wordnik; wait a minute.', 'bad');
    // Wordnik answers 404 for a word with no relations.
    if (!res.ok && res.status !== 404) return say(`Wordnik answered ${res.status}.`, 'bad');
    /** @type {any} */
    const data = res.ok ? await res.json() : [];
    found = { rhyme: [], synonym: [] };
    for (const group of Array.isArray(data) ? data : []) {
      const type = group?.relationshipType;
      if (type !== 'rhyme' && type !== 'synonym') continue;
      const words = (Array.isArray(group.words) ? group.words : []).map(String);
      found[type] = [...new Set(words)].filter((w) => w.toLowerCase() !== word);
    }
    render();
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

function render() {
  for (const k of ['rhyme', 'synonym']) {
    $(`tab-${k}`).setAttribute('aria-selected', String(k === kind));
    $(`tab-${k}`).textContent = `${k === 'rhyme' ? 'Rhymes' : 'Synonyms'} · ${found[k].length}`;
  }
  const list = found[kind];
  $('words').replaceChildren(
    ...list.map((w) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = w;
      b.title = `Look up “${w}”`;
      b.addEventListener('click', () => void find(w));
      return b;
    }),
  );
  const what = kind === 'rhyme' ? 'rhymes' : 'synonyms';
  const link = document.createElement('a');
  link.href = `https://www.wordnik.com/words/${encodeURIComponent(current)}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = current;
  link.title = `“${current}” on Wordnik`;
  $('status').className = 'status';
  $('status').replaceChildren(
    list.length ? `${list.length} ${what} for ` : `No ${what} for `,
    link,
    list.length ? '' : '.',
  );
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  void find($('q').value);
});
for (const k of ['rhyme', 'synonym'])
  $(`tab-${k}`).addEventListener('click', () => {
    kind = k;
    render();
  });

find(dash.props.word);
dash.onProps((props) => find(props.word));
