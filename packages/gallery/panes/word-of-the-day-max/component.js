// Wordnik's word of the day, plus the user's own word list as flashcards with spaced
// repetition (boxes that wait 1 to 32 days). Cards are kept in dash.storage. Calls to Wordnik
// are not cached (its Basic plan allows none), and words link to their page on Wordnik (OQ-166).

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
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const KEY = 'api_key={{secrets.WORDNIK_API_KEY}}';
const DAY = 86_400_000;
const WAIT = [0, 1, 2, 4, 8, 16, 32]; // days a card waits in each box
const MAX_CARDS = 300;

let tab = 'today';
let today = null; // { word, defs: [{ pos, text, source }] }
let current = null; // the card under review
const saved = /** @type {any} */ (await dash.storage.get('cards').catch(() => undefined));
let cards = Array.isArray(saved) ? saved.filter((c) => c && typeof c.word === 'string') : [];

const plain = (value) =>
  String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function dashMessage(err) {
  if (err?.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Wordnik API key in settings.';
  return `Could not reach Wordnik (${err?.code ?? 'error'}).`;
}

function httpMessage(status) {
  if (status === 401 || status === 403) return `Wordnik answered ${status} — check the API key.`;
  if (status === 429) return 'The Wordnik key has used its calls for this hour. Try again later.';
  return `Wordnik answered ${status}.`;
}

let timer;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('cards', cards).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

const wordnik = (word) => `https://www.wordnik.com/words/${encodeURIComponent(word)}`;

const due = () => cards.filter((c) => (Number(c.due) || 0) <= Date.now());

function addCard(word, defs) {
  const key = word.toLowerCase();
  if (cards.some((c) => c.word.toLowerCase() === key))
    return say(`"${word}" is already in your cards.`);
  if (cards.length >= MAX_CARDS)
    return say(`You have ${MAX_CARDS} cards, the most the pane keeps.`);
  const def = defs
    .slice(0, 2)
    .map((d) => `${d.pos ? `(${d.pos}) ` : ''}${d.text}`)
    .join(' · ')
    .slice(0, 300);
  cards.push({ word, def, box: 0, due: Date.now(), added: Date.now() });
  save();
  say(`Added "${word}".`);
  render();
}

function defsOf(list) {
  return (Array.isArray(list) ? list : [])
    .map((d) => ({
      text: plain(d?.text),
      pos: plain(d?.partOfSpeech),
      source: String(d?.sourceDictionary ?? d?.source ?? ''),
    }))
    .filter((d) => d.text)
    .slice(0, 3);
}

async function loadToday() {
  try {
    const res = await dash.fetch(`https://api.wordnik.com/v4/words.json/wordOfTheDay?${KEY}`);
    if (!res.ok) return say(httpMessage(res.status));
    const data = /** @type {any} */ (await res.json());
    const word = plain(data?.word);
    if (!word) return say('Wordnik has no word for today yet.');
    today = { word, defs: defsOf(data.definitions) };
    const example = (Array.isArray(data.examples) ? data.examples : [])
      .map((e) => plain(e?.text))
      .find(Boolean);
    $('example').hidden = !example;
    $('example').textContent = example ?? '';
    $('note').textContent = plain(data.note);
    renderToday();
  } catch (err) {
    say(dashMessage(err));
  }
}

function renderToday() {
  if (!today) return;
  $('word').textContent = today.word;
  $('word').href = wordnik(today.word);
  $('defs').replaceChildren(
    ...today.defs.map((d) => {
      const li = document.createElement('li');
      if (d.pos) {
        const pos = document.createElement('span');
        pos.className = 'pos';
        pos.textContent = `${d.pos} `;
        li.append(pos);
      }
      li.append(d.text);
      return li;
    }),
  );
  const have = cards.some((c) => c.word.toLowerCase() === today.word.toLowerCase());
  $('keep').hidden = false;
  $('keep').disabled = have;
  $('keep').textContent = have ? 'In your cards' : 'Add to my cards';
}

function renderReview() {
  const limit = Math.max(5, Number(dash.props.daily) || 20);
  const queue = due()
    .sort((a, b) => (Number(a.due) || 0) - (Number(b.due) || 0))
    .slice(0, limit);
  current = queue[0] ?? null;
  $('answer').hidden = true;
  $('show').hidden = !current;
  for (const b of queryAll('[data-grade]')) b.hidden = true;
  if (!current) {
    const next = cards.reduce((m, c) => Math.min(m, Number(c.due) || Infinity), Infinity);
    $('qword').textContent = cards.length ? 'All done for now' : 'No cards yet';
    $('answer').hidden = false;
    $('answer').textContent = cards.length
      ? `Next card ${Number.isFinite(next) ? new Date(next).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' }) : 'later'}.`
      : 'Add words in the Cards tab, or the word of the day.';
    return;
  }
  $('qword').textContent = current.word;
  $('answer').textContent = current.def || 'No definition saved.';
}

function grade(how) {
  if (!current) return;
  if (how === 'again') {
    current.box = 0;
    current.due = Date.now() + 10 * 60_000;
  } else {
    if (how === 'good') current.box = Math.min(WAIT.length - 1, (Number(current.box) || 0) + 1);
    current.due = Date.now() + Math.max(1, WAIT[current.box] ?? 1) * DAY;
  }
  save();
  render();
}

function renderCards() {
  const sorted = [...cards].sort((a, b) => (Number(a.due) || 0) - (Number(b.due) || 0));
  $('list').replaceChildren(
    ...sorted.map((c) => {
      const li = document.createElement('li');
      const w = document.createElement('a');
      w.className = 'w';
      w.href = wordnik(c.word);
      w.target = '_blank';
      w.rel = 'noopener noreferrer';
      w.textContent = c.word;
      const boxes = document.createElement('span');
      boxes.className = 'boxes';
      boxes.setAttribute('role', 'img');
      boxes.setAttribute('aria-label', `Box ${Number(c.box) || 0} of ${WAIT.length - 1}`);
      for (let i = 1; i < WAIT.length; i++) {
        const b = document.createElement('i');
        b.className = i <= (Number(c.box) || 0) ? 'on' : '';
        boxes.append(b);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${c.word}`);
      remove.addEventListener('click', () => {
        cards = cards.filter((x) => x !== c);
        save();
        render();
      });
      const d = document.createElement('span');
      d.className = 'd';
      d.textContent = c.def || 'No definition saved.';
      li.append(w, boxes, remove, d);
      return li;
    }),
  );
}

function render() {
  for (const b of queryAll('[data-tab]'))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const v of queryAll('.view')) v.hidden = v.id !== tab;
  const n = due().length;
  $('due').textContent = n ? `· ${n}` : '';
  $('count').textContent = cards.length ? `· ${cards.length}` : '';
  renderToday();
  renderReview();
  renderCards();
}

for (const b of queryAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    say('');
    render();
  });
$('show').addEventListener('click', () => {
  $('answer').hidden = false;
  $('show').hidden = true;
  for (const b of queryAll('[data-grade]')) b.hidden = false;
});
for (const b of queryAll('[data-grade]')) b.addEventListener('click', () => grade(b.dataset.grade));
$('keep').addEventListener('click', () => {
  if (today) addCard(today.word, today.defs);
});
$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const word = $('newword').value.trim();
  if (!/^[\p{L}' -]{1,40}$/u.test(word)) return say('Type one word or short phrase, letters only.');
  try {
    const res = await dash.fetch(
      `https://api.wordnik.com/v4/word.json/${encodeURIComponent(word)}/definitions?limit=5&useCanonical=true&includeRelated=false&${KEY}`,
    );
    if (res.status === 404) return say(`Wordnik has no definition for "${word}".`);
    if (!res.ok) return say(httpMessage(res.status));
    const defs = defsOf(await res.json());
    if (defs.length === 0) return say(`Wordnik has no definition for "${word}".`);
    $('newword').value = '';
    addCard(word, defs);
  } catch (err) {
    say(dashMessage(err));
  }
});

render();
dash.refresh(3600, loadToday);
dash.onProps(render);
