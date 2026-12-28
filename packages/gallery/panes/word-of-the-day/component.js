// Shows Wordnik's word of the day with up to three definitions, an example and its note.
// It asks Wordnik once an hour with the user's own API key. Nothing is cached: Wordnik's Basic
// plan allows no caching, and the word links to its page on Wordnik as its terms ask (OQ-166).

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
const SOURCES = {
  'ahd-5': 'The American Heritage Dictionary',
  century: 'The Century Dictionary',
  wiktionary: 'Wiktionary',
  webster: "Webster's 1913",
  wordnet: 'WordNet',
  gcide: 'GNU Collaborative International Dictionary',
};

// Wordnik text can carry markup such as <xref>; keep the words only.
const plain = (value) =>
  String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('card').hidden = text !== '';
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://api.wordnik.com/v4/words.json/wordOfTheDay?api_key={{secrets.WORDNIK_API_KEY}}',
    );
    if (res.status === 401 || res.status === 403)
      return say(`Wordnik answered ${res.status} — check the API key.`);
    if (res.status === 429)
      return say('The Wordnik key has used its calls for this hour. Trying again later.');
    if (!res.ok) return say(`Wordnik answered ${res.status} — trying again later.`);
    const data = /** @type {any} */ (await res.json());
    const word = plain(data?.word);
    if (!word) return say('Wordnik has no word for today yet.');
    $('word').textContent = word;
    $('word').href = `https://www.wordnik.com/words/${encodeURIComponent(word)}`;
    const day = String(data.pdd ?? data.publishDate ?? '').slice(0, 10);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T12:00:00`) : null;
    $('date').textContent = date
      ? date.toLocaleDateString('en', { day: 'numeric', month: 'short' })
      : '';
    const defs = (Array.isArray(data.definitions) ? data.definitions : [])
      .map((d) => ({
        text: plain(d?.text),
        pos: plain(d?.partOfSpeech),
        source: String(d?.source ?? ''),
      }))
      .filter((d) => d.text)
      .slice(0, 3);
    $('defs').replaceChildren(
      ...defs.map((d) => {
        const li = document.createElement('li');
        if (d.pos) {
          const pos = document.createElement('span');
          pos.className = 'pos';
          pos.textContent = `${d.pos} `;
          li.append(pos);
        }
        li.append(d.text);
        if (SOURCES[d.source]) {
          const src = document.createElement('span');
          src.className = 'src';
          src.textContent = ` — ${SOURCES[d.source]}`;
          li.append(src);
        }
        return li;
      }),
    );
    const example = (Array.isArray(data.examples) ? data.examples : [])
      .map((e) => plain(e?.text))
      .find(Boolean);
    $('example').hidden = !example || dash.props.examples === false;
    $('example').textContent = example ?? '';
    const note = plain(data.note);
    $('note').hidden = !note;
    $('note').textContent = note;
    say('');
  } catch (err) {
    if (err?.code === 'PROXY_SECRET_NOT_BOUND') return say('Add your Wordnik API key in settings.');
    say(`Could not reach Wordnik (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
