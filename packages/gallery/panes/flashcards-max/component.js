// Flashcard trainer: several decks on an SM-2 style spaced-repetition schedule, with due
// counts, review stats and line import/export. Decks and the review log live in dash.storage.
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const deckSelect = /** @type {HTMLSelectElement} */ ($('deck'));
const ALL = 'all';
const MAX_DECKS = 12;
const MAX_CARDS = 400; // per deck, which keeps each stored value well under 64 KB
const KEEP_LOG = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => keyOf(new Date());
function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return keyOf(new Date(y, m - 1, d + n));
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const span = (days) =>
  days < 1
    ? '<1d'
    : days < 31
      ? `${days}d`
      : days < 365
        ? `${Math.round(days / 30)}mo`
        : `${(days / 365).toFixed(1)}y`;

/**
 * A card: f front, b back, e ease, i gap in days, r reviews in a row known, l lapses,
 * d due date (YYYY-MM-DD), s seen at least once.
 * @typedef {{ f: string, b: string, e: number, i: number, r: number, l: number, d: string, s: boolean }} Card
 * @typedef {{ id: string, name: string, cards: Card[] }} Deck
 */
const newCard = (f, b) => ({ f, b, e: 2.5, i: 0, r: 0, l: 0, d: '', s: false });
const SAMPLES = [
  [
    'World capitals',
    'Australia|Canberra;Canada|Ottawa;Brazil|Brasília;Japan|Tokyo;Kenya|Nairobi;Turkey|Ankara;New Zealand|Wellington;Morocco|Rabat',
  ],
  [
    'Spanish basics',
    'hola|hello;gracias|thank you;por favor|please;adiós|goodbye;el perro|the dog;el gato|the cat;el agua|the water;el libro|the book',
  ],
];

/** @type {Deck[]} */
let decks = [];
/** @type {Record<string, number[]>} reviews, known (not Again), new cards seen */
let log = {};
let current = ALL;
let newPerDay = 10;
/** @type {{ deck: Deck, card: Card }[]} */
let queue = [];
let flipped = false;
let armed = false;
const dirty = new Set();
let timer;

// ---- storage ----
function cleanCards(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((c) => c && typeof c.f === 'string' && typeof c.b === 'string')
    .slice(0, MAX_CARDS)
    .map((c) => ({
      f: c.f.slice(0, 200),
      b: c.b.slice(0, 200),
      e: Number.isFinite(c.e) ? Math.min(5, Math.max(1.3, c.e)) : 2.5,
      i: Number.isFinite(c.i) ? Math.max(0, c.i) : 0,
      r: Number.isFinite(c.r) ? Math.max(0, c.r) : 0,
      l: Number.isFinite(c.l) ? Math.max(0, c.l) : 0,
      d: typeof c.d === 'string' && DATE.test(c.d) ? c.d : '',
      s: c.s === true,
    }));
}

async function load() {
  try {
    const index = await dash.storage.get('decks');
    const stored = await dash.storage.get('log');
    if (stored && typeof stored === 'object' && !Array.isArray(stored))
      for (const [k, v] of Object.entries(stored))
        if (DATE.test(k) && Array.isArray(v)) log[k] = [0, 1, 2].map((n) => Number(v[n]) || 0);
    if (Array.isArray(index)) {
      for (const d of index.slice(0, MAX_DECKS)) {
        if (!d || typeof d.id !== 'string' || typeof d.name !== 'string') continue;
        decks.push({
          id: d.id,
          name: d.name.slice(0, 40),
          cards: cleanCards(await dash.storage.get(`deck-${d.id}`)),
        });
      }
      return;
    }
  } catch (err) {
    dash.log('could not read the decks:', err.code ?? err);
  }
  if (decks.length === 0)
    decks = SAMPLES.map(([name, text], n) => ({
      id: `d${n + 1}`,
      name,
      cards: text.split(';').map((pair) => {
        const [f, b] = pair.split('|');
        return newCard(f, b);
      }),
    }));
  // The sample decks are written in full with the first change.
  for (const d of decks) dirty.add(d.id);
}

function markDirty(deck) {
  if (deck) dirty.add(deck.id);
  clearTimeout(timer);
  timer = setTimeout(save, 1000);
}

// Writes only the decks that changed, the index and the log: a few writes a second at most.
function save() {
  const fail = (err) => dash.log('not saved:', err.code ?? err);
  const oldest = addDays(today(), -KEEP_LOG);
  log = Object.fromEntries(Object.entries(log).filter(([k]) => k >= oldest));
  dash.storage
    .set(
      'decks',
      decks.map(({ id, name }) => ({ id, name })),
    )
    .catch(fail);
  dash.storage.set('log', log).catch(fail);
  for (const id of dirty) {
    const deck = decks.find((d) => d.id === id);
    (deck ? dash.storage.set(`deck-${id}`, deck.cards) : dash.storage.remove(`deck-${id}`)).catch(
      fail,
    );
  }
  dirty.clear();
}

// ---- schedule ----
// SM-2 style: the gap goes 1 day, 6 days, then grows by the card's ease. Again starts over
// and lowers the ease by 0.2; Hard lowers it by 0.15 and grows the gap slowly; Easy adds 0.15.
function schedule(c, g) {
  const e = Math.min(5, Math.max(1.3, c.e + [-0.2, -0.15, 0, 0.15][g]));
  if (g === 0) return { e, i: 0, r: 0, l: c.l + 1, d: today() };
  let i;
  if (c.r === 0) i = [0, 1, 1, 4][g];
  else if (c.r === 1) i = [0, 3, 6, 8][g];
  else if (g === 1) i = Math.max(c.i + 1, Math.round(c.i * 1.2));
  else i = Math.max(c.i + 1, Math.round(c.i * e * (g === 3 ? 1.3 : 1)));
  i = Math.min(i, 3650);
  return { e, i, r: c.r + 1, l: c.l, d: addDays(today(), i) };
}

const chosen = () => (current === ALL ? decks : decks.filter((d) => d.id === current));
const isDue = (c, t) => c.s && c.d <= t;

function buildQueue() {
  const t = today();
  const fresh = Math.max(0, newPerDay - (log[t]?.[2] ?? 0));
  const due = [];
  const unseen = [];
  for (const deck of chosen())
    for (const card of deck.cards) {
      if (isDue(card, t)) due.push({ deck, card });
      else if (!card.s) unseen.push({ deck, card });
    }
  due.sort((a, b) => (a.card.d < b.card.d ? -1 : a.card.d > b.card.d ? 1 : 0));
  queue = [...due, ...unseen.slice(0, fresh)];
  flipped = false;
}

function grade(g) {
  const item = queue[0];
  if (!item || !flipped) return;
  const t = today();
  const entry = log[t] ?? [0, 0, 0];
  entry[0] += 1;
  if (g > 0) entry[1] += 1;
  if (!item.card.s) entry[2] += 1;
  log[t] = entry;
  Object.assign(item.card, schedule(item.card, g), { s: true });
  queue = queue.slice(1);
  // Again: the card comes back after a few others today.
  if (g === 0) queue.splice(Math.min(3, queue.length), 0, item);
  flipped = false;
  markDirty(item.deck);
  drawStudy();
}

// ---- drawing ----
function option(text, value) {
  const o = document.createElement('option');
  o.textContent = text;
  o.value = value;
  return o;
}

function drawHead() {
  const keep = current;
  deckSelect.replaceChildren(
    option(`All decks (${decks.length})`, ALL),
    ...decks.map((d) => option(d.name, d.id)),
  );
  current = keep === ALL || decks.some((d) => d.id === keep) ? keep : ALL;
  deckSelect.value = current;
}

function drawDue() {
  const t = today();
  const due = chosen().reduce((n, d) => n + d.cards.filter((c) => isDue(c, t)).length, 0);
  const unseen = queue.filter((q) => !q.card.s).length;
  $('due').textContent = `${due} due · ${unseen} new`;
}

function drawStudy() {
  drawDue();
  const item = queue[0];
  const grades = /** @type {NodeListOf<HTMLButtonElement>} */ (
    $('grades').querySelectorAll('button')
  );
  $('grades').hidden = !item || !flipped;
  $('flip').hidden = Boolean(item) && flipped;
  $('back').hidden = !item || !flipped;
  if (!item) {
    const t = today();
    const next = chosen()
      .flatMap((d) => d.cards)
      .filter((c) => c.s && c.d > t)
      .map((c) => c.d)
      .sort()[0];
    $('side').textContent = 'All done for now';
    $('front').textContent = next
      ? `The next card is due in ${daysBetween(t, next)} day${daysBetween(t, next) === 1 ? '' : 's'}.`
      : chosen().some((d) => d.cards.length > 0)
        ? 'No cards are due.'
        : 'This deck is empty: add cards on the Cards tab.';
    $('flip').textContent = 'Check again';
    return;
  }
  $('side').textContent =
    `${item.deck.name} · ${item.card.s ? `review, gap ${span(item.card.i)}` : 'new card'}`;
  $('front').textContent = item.card.f;
  $('back').textContent = item.card.b;
  $('flip').textContent = 'Show answer';
  grades.forEach((b, g) => {
    const small = b.querySelector('small');
    if (small) small.textContent = g === 0 ? '<1d' : span(schedule(item.card, g).i);
  });
}

function deckForCards() {
  return decks.find((d) => d.id === current) ?? null;
}

function drawCards() {
  const deck = deckForCards();
  const list = $('list');
  for (const id of ['deck-name', 'del-deck', 'add-front', 'add-back', 'import', 'export'])
    /** @type {HTMLInputElement} */ ($(id)).disabled = !deck;
  field('deck-name').value = deck ? deck.name : '';
  field('deck-name').placeholder = deck ? '' : 'Pick one deck above';
  armed = false;
  $('del-deck').textContent = 'Delete deck';
  if (!deck) {
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = 'Pick one deck in the list above to edit its cards, or make a new deck.';
    list.replaceChildren(li);
    return;
  }
  const t = today();
  if (deck.cards.length === 0) {
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = 'No cards yet. Add one above, or paste lines below.';
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(
    ...deck.cards.map((card) => {
      const li = document.createElement('li');
      const f = document.createElement('span');
      f.textContent = card.f;
      const b = document.createElement('span');
      b.textContent = card.b;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = !card.s
        ? 'new'
        : card.d <= t
          ? 'due'
          : `in ${span(daysBetween(t, card.d))}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete ${card.f}`);
      del.addEventListener('click', () => {
        deck.cards = deck.cards.filter((c) => c !== card);
        markDirty(deck);
        buildQueue();
        drawCards();
        drawStudy();
      });
      li.append(f, b, when, del);
      return li;
    }),
  );
}

function svgEl(name, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function drawStats() {
  const t = today();
  const cards = chosen().flatMap((d) => d.cards);
  const seen = cards.filter((c) => c.s);
  const week = addDays(t, 7);
  let reviews = 0;
  let good = 0;
  for (let n = 0; n < 30; n += 1) {
    const e = log[addDays(t, -n)];
    if (e) {
      reviews += e[0];
      good += e[1];
    }
  }
  const ease = seen.length ? seen.reduce((s, c) => s + c.e, 0) / seen.length : 2.5;
  const tiles = [
    ['Due today', seen.filter((c) => c.d <= t).length, true],
    ['Due this week', seen.filter((c) => c.d <= week).length],
    ['Cards', cards.length],
    ['New', cards.length - seen.length],
    ['Learning', seen.filter((c) => c.i < 21).length],
    ['Mature (21d+)', seen.filter((c) => c.i >= 21).length],
    ['Retention 30d', reviews ? `${Math.round((good / reviews) * 100)}%` : '–', true],
    ['Average ease', ease.toFixed(2)],
    ['Lapses', seen.reduce((s, c) => s + c.l, 0)],
  ];
  $('tiles').replaceChildren(
    ...tiles.map(([label, value, big]) => {
      const div = document.createElement('div');
      if (big) div.className = 'big';
      const dt = document.createElement('dt');
      dt.textContent = String(label);
      const dd = document.createElement('dd');
      dd.textContent = String(value);
      div.append(dt, dd);
      return div;
    }),
  );
  const days = Array.from({ length: 14 }, (_, n) => addDays(t, n - 13));
  const counts = days.map((d) => log[d]?.[0] ?? 0);
  const top = Math.max(1, ...counts);
  const w = 420 / 14;
  const els = [svgEl('line', { x1: 0, x2: 420, y1: 100, y2: 100, class: 'base' })];
  days.forEach((d, n) => {
    const h = (counts[n] / top) * 80;
    const x = n * w + 4;
    els.push(
      svgEl('rect', {
        x,
        y: 100 - h,
        width: w - 8,
        height: Math.max(h, 0.5),
        rx: 2,
        class: d === t ? 'bar today' : 'bar',
      }),
    );
    if (counts[n] > 0)
      els.push(svgEl('text', { x: x + (w - 8) / 2, y: 96 - h }, String(counts[n])));
    els.push(
      svgEl('text', { x: x + (w - 8) / 2, y: 114 }, d === t ? 'today' : String(Number(d.slice(8)))),
    );
  });
  const total = counts.reduce((a, b) => a + b, 0);
  const chart = $('chart');
  chart.replaceChildren(...els);
  chart.setAttribute('aria-label', `${total} reviews over the last 14 days, ${counts[13]} today`);
}

function drawAll() {
  drawHead();
  buildQueue();
  drawStudy();
  drawCards();
  drawStats();
}

// ---- events ----
function flip() {
  if (queue.length === 0) {
    buildQueue();
    drawStudy();
    return;
  }
  flipped = !flipped;
  drawStudy();
}

$('card').addEventListener('click', flip);
$('flip').addEventListener('click', flip);
for (const b of /** @type {NodeListOf<HTMLElement>} */ (
  $('grades').querySelectorAll('[data-grade]')
))
  b.addEventListener('click', () => {
    grade(Number(b.dataset.grade));
    drawStats();
  });
$('pane').addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (['1', '2', '3', '4'].includes(e.key) && flipped) {
    grade(Number(e.key) - 1);
    drawStats();
  }
});
deckSelect.addEventListener('change', () => {
  current = deckSelect.value;
  drawAll();
});

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const deck = deckForCards();
  const f = field('add-front').value.trim();
  const b = field('add-back').value.trim();
  if (!deck || f === '' || b === '' || deck.cards.length >= MAX_CARDS) return;
  deck.cards.push(newCard(f, b));
  field('add-front').value = '';
  field('add-back').value = '';
  field('add-front').focus();
  markDirty(deck);
  buildQueue();
  drawCards();
  drawStudy();
});

field('deck-name').addEventListener('change', () => {
  const deck = deckForCards();
  const name = field('deck-name').value.trim().slice(0, 40);
  if (!deck || name === '') return;
  deck.name = name;
  markDirty(null);
  drawHead();
});

$('new-deck').addEventListener('click', () => {
  if (decks.length >= MAX_DECKS) {
    $('io-note').textContent = `Up to ${MAX_DECKS} decks.`;
    return;
  }
  const id = `d${Date.now().toString(36)}`;
  decks.push({ id, name: `Deck ${decks.length + 1}`, cards: [] });
  current = id;
  markDirty(decks.at(-1));
  drawAll();
  field('deck-name').focus();
});

// Deleting a deck takes two presses, as the sandbox has no confirm().
$('del-deck').addEventListener('click', () => {
  const deck = deckForCards();
  if (!deck) return;
  if (!armed) {
    armed = true;
    $('del-deck').textContent = `Press again to delete ${deck.cards.length} cards`;
    return;
  }
  decks = decks.filter((d) => d !== deck);
  dirty.add(deck.id);
  current = ALL;
  markDirty(null);
  drawAll();
});

$('import').addEventListener('click', () => {
  const deck = deckForCards();
  if (!deck) return;
  const have = new Set(deck.cards.map((c) => c.f.toLowerCase()));
  let added = 0;
  let skipped = 0;
  for (const line of /** @type {HTMLTextAreaElement} */ ($('lines')).value.split(/\r?\n/u)) {
    if (line.trim() === '') continue;
    const at = line.includes('|') ? line.indexOf('|') : line.indexOf('\t');
    const f = at < 0 ? '' : line.slice(0, at).trim().slice(0, 200);
    const b =
      at < 0
        ? ''
        : line
            .slice(at + 1)
            .trim()
            .slice(0, 200);
    if (f === '' || b === '' || have.has(f.toLowerCase()) || deck.cards.length >= MAX_CARDS) {
      skipped += 1;
      continue;
    }
    have.add(f.toLowerCase());
    deck.cards.push(newCard(f, b));
    added += 1;
  }
  $('io-note').textContent =
    `Added ${added} card${added === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} (no | , empty, repeated or deck full)` : ''}.`;
  if (added) {
    markDirty(deck);
    buildQueue();
    drawCards();
    drawStudy();
  }
});

$('export').addEventListener('click', () => {
  const deck = deckForCards();
  if (!deck) return;
  /** @type {HTMLTextAreaElement} */ ($('lines')).value = deck.cards
    .map((c) => `${c.f} | ${c.b}`)
    .join('\n');
  $('io-note').textContent = `${deck.cards.length} lines. Copy them to keep or share the deck.`;
});

const tabs = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]'));
function select(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== name;
  if (name === 'stats') drawStats();
}
for (const t of tabs) t.addEventListener('click', () => select(t.dataset.tab));

function readProps(props) {
  const n = Number(props.newPerDay);
  newPerDay = Number.isFinite(n) ? Math.min(100, Math.max(1, Math.round(n))) : 10;
}

await load();
readProps(dash.props);
dash.onProps((props) => {
  readProps(props);
  buildQueue();
  drawStudy();
});
select('study');
drawAll();
