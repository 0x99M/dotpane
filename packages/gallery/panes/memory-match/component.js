// A 4 × 4 memory game: flip two cards at a time to find the eight pairs. It counts moves and keeps
// the fewest moves for a full board in dash.storage. Arrow keys move between cards.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DECKS = {
  Fruit: [
    ['🍎', 'apple'],
    ['🍌', 'banana'],
    ['🍇', 'grapes'],
    ['🍒', 'cherries'],
    ['🍋', 'lemon'],
    ['🍑', 'peach'],
    ['🍍', 'pineapple'],
    ['🥝', 'kiwi'],
  ],
  Animals: [
    ['🦊', 'fox'],
    ['🐼', 'panda'],
    ['🐸', 'frog'],
    ['🦉', 'owl'],
    ['🐙', 'octopus'],
    ['🦒', 'giraffe'],
    ['🐢', 'turtle'],
    ['🦔', 'hedgehog'],
  ],
  Space: [
    ['🌙', 'moon'],
    ['⭐', 'star'],
    ['🪐', 'planet'],
    ['☄️', 'comet'],
    ['🚀', 'rocket'],
    ['🛰️', 'satellite'],
    ['🌍', 'earth'],
    ['☀️', 'sun'],
  ],
};
const SIZE = 4;

const stored = await dash.storage.get('best').catch(() => undefined);
let best =
  Number.isInteger(stored) && Number(stored) >= 8 && Number(stored) < 10000 ? Number(stored) : null;
let deck = 'Fruit';
let cards = []; // { face, name, up, done }
let open = []; // indexes of the face-up, unmatched cards (0–2)
let moves = 0;
let found = 0;
let focus = 0;
let started = 0;
let hideTimer;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function label(card, i) {
  const where = `row ${Math.floor(i / SIZE) + 1}, column ${(i % SIZE) + 1}`;
  if (card.done) return `${card.name}, matched, ${where}`;
  return card.up ? `${card.name}, ${where}` : `Hidden card, ${where}`;
}

function draw() {
  const buttons = $('board').children;
  cards.forEach((card, i) => {
    const b = buttons[i];
    b.textContent = card.up || card.done ? card.face : '';
    b.classList.toggle('up', card.up);
    b.classList.toggle('done', card.done);
    b.setAttribute('aria-label', label(card, i));
    b.tabIndex = i === focus ? 0 : -1;
  });
  $('moves').textContent = `Moves ${moves}`;
  $('best').textContent = best === null ? 'Best –' : `Best ${best}`;
}

function deal() {
  clearTimeout(hideTimer);
  const faces = DECKS[deck] ?? DECKS.Fruit;
  cards = shuffle([...faces, ...faces]).map(([face, name]) => ({
    face,
    name,
    up: false,
    done: false,
  }));
  open = [];
  moves = 0;
  found = 0;
  started = 0;
  focus = Math.min(focus, cards.length - 1);
  $('board').replaceChildren(
    ...cards.map((_, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'card';
      b.setAttribute('role', 'gridcell');
      b.addEventListener('click', () => flip(i));
      b.addEventListener('focus', () => {
        focus = i;
      });
      return b;
    }),
  );
  $('status').textContent = 'Find the pairs';
  draw();
}

function hideOpen() {
  clearTimeout(hideTimer);
  for (const i of open) {
    cards[i].up = false;
    $('board').children[i].classList.remove('miss');
  }
  open = [];
  draw();
}

function won() {
  const secs = Math.round((Date.now() - started) / 1000);
  const time = secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} s` : `${secs} s`;
  const record = best === null || moves < best;
  if (record) {
    best = moves;
    dash.storage.set('best', best).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  $('status').textContent = record
    ? `New best: ${moves} moves in ${time}`
    : `Done in ${moves} moves, ${time}`;
  draw();
}

function flip(i) {
  const card = cards[i];
  if (card.done || card.up) return;
  if (open.length === 2) hideOpen();
  if (started === 0) started = Date.now();
  card.up = true;
  open.push(i);
  if (open.length === 2) {
    moves += 1;
    const [a, b] = open;
    if (cards[a].face === cards[b].face) {
      cards[a].done = cards[b].done = true;
      cards[a].up = cards[b].up = false;
      open = [];
      found += 1;
      if (found === cards.length / 2) {
        won();
        return;
      }
      $('status').textContent = `Pair ${found} of ${cards.length / 2}`;
    } else {
      $('status').textContent = 'Not a pair';
      draw();
      for (const j of open) $('board').children[j].classList.add('miss');
      hideTimer = setTimeout(hideOpen, 900);
      return;
    }
  }
  draw();
}

$('board').addEventListener('keydown', (e) => {
  const moveBy = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE }[e.key];
  let next;
  if (moveBy !== undefined) next = focus + moveBy;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = cards.length - 1;
  else return;
  e.preventDefault();
  if (next < 0 || next >= cards.length) return;
  focus = next;
  draw();
  $('board').children[focus].focus();
});
$('new').addEventListener('click', deal);

function applyProps(props) {
  const name = String(props.deck);
  deck = Object.hasOwn(DECKS, name) ? name : 'Fruit';
  deal();
}
dash.onProps(applyProps);
applyProps(dash.props);
