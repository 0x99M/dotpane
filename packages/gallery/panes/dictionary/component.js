// Looks up a word in Wiktionary's REST API (keyless) and lists its English meanings by part of
// speech. It calls out when it opens and each time you look up a word.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const parser = new DOMParser();

/** Wiktionary sends small HTML fragments; parse them inertly and keep only the text. */
function plain(html) {
  const doc = parser.parseFromString(String(html ?? ''), 'text/html');
  return doc.body.textContent.replace(/\s+/gu, ' ').trim();
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

async function fetchWord(word) {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.replaceAll(' ', '_'))}`;
  return dash.fetch(url, { headers: { accept: 'application/json' }, cache: 3600 });
}

async function lookup(raw) {
  const word = String(raw ?? '')
    .trim()
    .slice(0, 60);
  if (word === '') return say('Type a word to look up.');
  $('word').textContent = word;
  $('q').value = word;
  say('Looking up…');
  try {
    let res = await fetchWord(word);
    // Titles are case-sensitive: "Paris" exists, "Lantern" does not.
    if (res.status === 404 && word !== word.toLowerCase())
      res = await fetchWord(word.toLowerCase());
    if (res.status === 404) {
      $('entries').replaceChildren();
      return say(`Wiktionary has no entry for “${word}”.`);
    }
    if (!res.ok) return say(`Wiktionary answered ${res.status}.`, 'bad');
    /** @type {any} */
    const data = await res.json();
    render(Array.isArray(data?.en) ? data.en : [], word);
  } catch (err) {
    say('Could not reach Wiktionary.', 'bad');
    dash.log('Wiktionary call failed:', err.code ?? err);
  }
}

function render(sections, word) {
  const per = Math.min(10, Math.max(1, Math.round(Number(dash.props.perPart) || 3)));
  const box = $('entries');
  box.replaceChildren();
  let shown = 0;
  for (const s of sections) {
    const meanings = (Array.isArray(s.definitions) ? s.definitions : [])
      .map((d) => plain(d?.definition))
      .filter((t) => t !== '');
    if (meanings.length === 0) continue;
    const part = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = String(s.partOfSpeech ?? 'Meaning');
    const ol = document.createElement('ol');
    for (const m of meanings.slice(0, per)) {
      const li = document.createElement('li');
      li.textContent = m;
      ol.append(li);
    }
    part.append(h, ol);
    if (meanings.length > per) {
      const more = document.createElement('p');
      more.className = 'muted more';
      more.textContent = `${meanings.length - per} more`;
      part.append(more);
    }
    box.append(part);
    shown += 1;
  }
  say(shown ? 'Definitions from Wiktionary (CC BY-SA).' : `No English meanings for “${word}”.`);
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  void lookup($('q').value);
});

lookup(dash.props.word);
dash.onProps((props) => lookup(props.word));
