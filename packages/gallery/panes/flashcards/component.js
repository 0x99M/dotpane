// One deck of flashcards: flip a card, mark it known or not, and missed cards come round again
// until every card is known. The deck is kept in dash.storage; the round is not.
const $ = (id) => document.getElementById(id);
const button = (id) => /** @type {HTMLButtonElement} */ ($(id));
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const MAX_CARDS = 200;
const SAMPLE = [
  ['Capital of Australia', 'Canberra'],
  ['Capital of Canada', 'Ottawa'],
  ['Capital of Brazil', 'Brasília'],
  ['Capital of Japan', 'Tokyo'],
  ['Capital of Kenya', 'Nairobi'],
  ['Capital of Turkey', 'Ankara'],
  ['Capital of New Zealand', 'Wellington'],
  ['Capital of Morocco', 'Rabat'],
].map(([f, b]) => ({ f, b }));

/** @type {{ f: string, b: string }[]} */
let cards = SAMPLE;
/** @type {number[]} */
let queue = [];
let known = 0;
let misses = 0;
let flipped = false;
let shuffle = true;
let backFirst = false;
let armed = false;

function clean(value) {
  if (!Array.isArray(value)) return null;
  return value
    .filter((c) => c && typeof c.f === 'string' && typeof c.b === 'string')
    .map((c) => ({ f: c.f.slice(0, 200), b: c.b.slice(0, 200) }))
    .slice(0, MAX_CARDS);
}

function mix(list) {
  const out = [...list];
  if (!shuffle) return out;
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function restart() {
  queue = mix(cards.map((_, i) => i));
  known = 0;
  misses = 0;
  flipped = false;
  render();
}

function save() {
  dash.storage.set('cards', cards).catch((err) => dash.log('not saved:', err.code ?? err));
}

function render() {
  const card = $('card');
  const total = cards.length;
  $('score').textContent = `${known} of ${total} known`;
  $('fill').style.width = `${total ? (known / total) * 100 : 0}%`;
  const current = cards[queue[0]];
  const done = current === undefined;
  card.classList.toggle('back', flipped && !done);
  button('miss').hidden = !flipped || done;
  button('know').hidden = !flipped || done;
  button('flip').hidden = flipped && !done;
  button('delete').disabled = done;
  armed = false;
  button('delete').textContent = 'Delete this card';
  if (total === 0) {
    $('side').textContent = 'Empty deck';
    $('face').textContent = 'Add a card to start.';
    button('flip').textContent = 'Add a card';
    return;
  }
  if (done) {
    $('side').textContent = 'Done';
    $('face').textContent =
      misses === 0
        ? `All ${total} known first time.`
        : `All ${total} known, with ${misses} miss${misses === 1 ? '' : 'es'} on the way.`;
    button('flip').textContent = 'Go again';
    return;
  }
  const showBack = flipped !== backFirst;
  $('side').textContent = flipped ? 'Answer' : backFirst ? 'Back' : 'Front';
  $('face').textContent = showBack ? current.b : current.f;
  button('flip').textContent = 'Show answer';
  card.setAttribute(
    'aria-label',
    `${flipped ? 'Answer' : 'Question'}: ${$('face').textContent}. Press to turn over.`,
  );
}

function flip() {
  if (cards.length === 0) {
    openAdd(true);
    return;
  }
  if (queue.length === 0) {
    restart();
    return;
  }
  flipped = !flipped;
  render();
}

function grade(ok) {
  if (!flipped || queue.length === 0) return;
  const [first, ...rest] = queue;
  if (ok) known += 1;
  else misses += 1;
  queue = ok ? rest : [...rest, first];
  flipped = false;
  render();
}

function openAdd(open) {
  $('add').hidden = !open;
  $('toggle-add').setAttribute('aria-expanded', String(open));
  if (open) field('front').focus();
}

$('card').addEventListener('click', flip);
$('flip').addEventListener('click', flip);
$('know').addEventListener('click', () => grade(true));
$('miss').addEventListener('click', () => grade(false));
$('restart').addEventListener('click', restart);
$('toggle-add').addEventListener('click', () => openAdd($('add').hidden));
$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = field('front').value.trim();
  const b = field('back').value.trim();
  if (f === '' || b === '' || cards.length >= MAX_CARDS) return;
  cards = [...cards, { f, b }];
  queue.push(cards.length - 1);
  field('front').value = '';
  field('back').value = '';
  field('front').focus();
  save();
  render();
});
// Deleting takes two presses, as the sandbox has no confirm().
$('delete').addEventListener('click', () => {
  if (queue.length === 0) return;
  if (!armed) {
    armed = true;
    button('delete').textContent = 'Press again to delete';
    return;
  }
  const gone = queue[0];
  cards = cards.filter((_, i) => i !== gone);
  queue = queue.slice(1).map((i) => (i > gone ? i - 1 : i));
  flipped = false;
  save();
  render();
});
$('pane').addEventListener('keydown', (e) => {
  // Space and Enter already press the focused card; the arrows mark it.
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'ArrowRight') grade(true);
  else if (e.key === 'ArrowLeft') grade(false);
});

function readProps(props) {
  shuffle = props.shuffle !== false;
  backFirst = props.backFirst === true;
}

try {
  cards = clean(await dash.storage.get('cards')) ?? SAMPLE;
} catch (err) {
  dash.log('could not read the deck:', err.code ?? err);
}
readProps(dash.props);
dash.onProps((props) => {
  readProps(props);
  restart();
});
restart();
