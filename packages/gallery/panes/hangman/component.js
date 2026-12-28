// Guess a hidden word one letter at a time before six wrong letters finish the drawing. Words come
// from a built-in list; the game in progress and your wins, losses and streaks live in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const LIVES = 6;
const WORDS = `
bell bird boat bone cave clay coin crab deer dove drum dust farm fern flag foam fork frog gate
gift goat harp hawk hive horn iris jade kite lake lamp leaf lime lion loaf mask mill mint moon
nest oven pear pier pond rain reef ring robe rope sail salt seed silk snow sock soup star swan
tide tent toad vase vine wave wolf wool yarn zinc acorn amber anvil apron badge basil beach berry
blaze bloom bread brick brook cabin camel candy cargo chalk cider cliff cloud cobra coral crane
crown daisy dune eagle ember fable feast flame flint flute forge frost geese giant glove grain
grape grove haven heron honey igloo inlet jewel karma koala lemon llama lodge lotus maple marsh
melon mango moose motor noble ocean olive onion opera otter oasis paddle panda pearl pecan piano
pilot plaza plume quail quilt radar raven ridge river robin rover saint scarf shark sheep shore
skate slate smoke spice spoon stone storm sugar swamp table thorn tiger toast tower trail tulip
umbra valve vapor viola waltz whale wheat willow yacht zebra anchor autumn bamboo banjo barrel
basket beacon beetle bishop blanket bonnet bottle breeze bridge bucket butter cactus candle canoe
canyon carpet castle cattle cellar cherry chimney circus cobalt coffee comet cookie copper cotton
cradle cricket dagger desert dragon falcon fennel fiddle forest fossil garden garlic ginger glacier
goblet granite gravel harbor hazel helmet hermit hollow hornet island jacket jaguar jasmine kettle
kitten ladder lagoon lantern lizard locket magnet mammoth marble meadow mirror mitten monkey mosaic
muffin nectar nutmeg orchid oyster paddock parrot pebble pepper pigeon pillow pirate planet pocket
pollen poplar puzzle rabbit raisin ribbon rocket saddle salmon sapling satchel shovel silver
spider spiral spruce squash statue summer sunset tablet teapot thimble thistle timber tomato
trumpet tunnel turnip turtle velvet violin walnut wander window winter wizard zephyr balcony
biscuit blossom buffalo caravan cathedral chestnut compass cupboard dolphin drizzle eclipse
elephant evergreen feather festival firefly flamingo fountain gazelle harvest hedgehog horizon
iceberg journey kingdom lavender leopard library lighthouse mandolin marigold meteor midnight
mushroom necklace notebook octopus orchard origami paradise peacock penguin pinecone platypus
porcupine pumpkin quarry rainbow raspberry sandcastle scarecrow seashell skylight snowflake
sparrow squirrel strawberry sunflower telescope thunder tortoise treasure umbrella volcano
waterfall whistle wildflower windmill woodland
`
  .split(/\s+/u)
  .filter((w) => /^[a-z]{4,12}$/u.test(w));
const LENGTHS = {
  Any: [4, 12],
  '4–5 letters': [4, 5],
  '6–7 letters': [6, 7],
  '8 letters or more': [8, 12],
};

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedStats = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
const stats = {
  won: count(savedStats?.won),
  lost: count(savedStats?.lost),
  streak: count(savedStats?.streak),
  best: count(savedStats?.best),
};

// A saved game is a word from the list and the letters guessed so far; anything else is dropped.
function restore(v) {
  if (typeof v?.word !== 'string' || !WORDS.includes(v.word)) return null;
  if (typeof v.guessed !== 'string' || !/^[a-z]{0,26}$/u.test(v.guessed)) return null;
  return { word: v.word, guessed: [...new Set(v.guessed)] };
}

let range = LENGTHS.Any;
let recent = [];
let game = restore(await dash.storage.get('game').catch(() => undefined));
let newArmed = 0;

const misses = () => game.guessed.filter((l) => !game.word.includes(l));
const isWon = () => [...game.word].every((l) => game.guessed.includes(l));
const isLost = () => misses().length >= LIVES;
const isOver = () => isWon() || isLost();

function pick() {
  let pool = WORDS.filter((w) => w.length >= range[0] && w.length <= range[1]);
  const fresh = pool.filter((w) => !recent.includes(w));
  if (fresh.length) pool = fresh;
  const word = pool[Math.floor(Math.random() * pool.length)];
  recent = [word, ...recent].slice(0, 40);
  return { word, guessed: [] };
}

function save() {
  const data = isOver() ? null : { word: game.word, guessed: game.guessed.join('') };
  const done =
    data === null
      ? dash.storage.remove('game')
      : dash.storage.set('game', data).then(() => undefined);
  done.catch((err) => dash.log('not saved:', err.code ?? err));
}

function saveStats() {
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
}

const keys = [...'abcdefghijklmnopqrstuvwxyz'].map((letter) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = letter;
  button.addEventListener('click', () => guess(letter));
  return button;
});
$('keys').replaceChildren(...keys);
const parts = [...document.querySelectorAll('.body .part')];

function render() {
  const missed = misses();
  const won = isWon();
  const lost = isLost();
  const pane = document.querySelector('.pane');
  pane.classList.toggle('won', won);
  pane.classList.toggle('lost', lost);

  parts.forEach((part, i) => part.classList.toggle('on', i < missed.length));
  $('figure').setAttribute('aria-label', `Drawing, ${missed.length} of ${LIVES} strokes`);

  const letters = [...game.word].map((l) => {
    const span = document.createElement('span');
    const shown = game.guessed.includes(l);
    span.textContent = shown || lost ? l : ' ';
    if (!shown && lost) span.className = 'missed';
    return span;
  });
  $('word').replaceChildren(...letters);
  $('word').setAttribute(
    'aria-label',
    `Word, ${game.word.length} letters: ${[...game.word]
      .map((l) => (game.guessed.includes(l) || lost ? l : 'blank'))
      .join(' ')}`,
  );
  $('misses').textContent = missed.length ? `Misses: ${missed.join(' ')}` : 'No misses yet';

  keys.forEach((button) => {
    const l = button.textContent;
    const used = game.guessed.includes(l);
    button.className = used ? (game.word.includes(l) ? 'hit' : 'miss') : '';
    button.disabled = used || won || lost;
    button.setAttribute(
      'aria-label',
      `${l.toUpperCase()}${used ? (game.word.includes(l) ? ', in the word' : ', not in the word') : ''}`,
    );
  });

  const status = $('status');
  status.className = `status${won ? ' won' : lost ? ' lost' : ''}`;
  const left = LIVES - missed.length;
  if (won) status.textContent = `You got it! Streak ${stats.streak}`;
  else if (lost) status.textContent = `Out of guesses — it was “${game.word}”`;
  else
    status.textContent = `${game.word.length} letters · ${left} ${left === 1 ? 'miss' : 'misses'} left`;

  const played = stats.won + stats.lost;
  $('score').textContent = played
    ? `Won ${stats.won} of ${played} · best streak ${stats.best}`
    : 'Your first word';
}

function guess(letter) {
  if (isOver() || game.guessed.includes(letter)) return;
  game.guessed.push(letter);
  if (isWon()) {
    stats.won += 1;
    stats.streak += 1;
    stats.best = Math.max(stats.best, stats.streak);
    saveStats();
  } else if (isLost()) {
    stats.lost += 1;
    stats.streak = 0;
    saveStats();
  }
  save();
  render();
}

function newGame() {
  if (game.guessed.length && !isOver()) {
    if (Date.now() > newArmed) {
      newArmed = Date.now() + 3000;
      $('status').textContent = 'Press New again to give up this word';
      return;
    }
    stats.lost += 1;
    stats.streak = 0;
    saveStats();
  }
  newArmed = 0;
  game = pick();
  save();
  render();
}

$('new').addEventListener('click', newGame);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (/^[a-z]$/u.test(key)) {
    e.preventDefault();
    guess(key);
  } else if (e.key === 'Enter' && isOver()) {
    e.preventDefault();
    newGame();
  }
});

function applyProps(props) {
  const next = LENGTHS[props.length] ?? LENGTHS.Any;
  const changed = next !== range;
  range = next;
  // A new length applies at once when no letter has been guessed yet.
  if (!game || (changed && !game.guessed.length)) {
    game = pick();
    save();
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
