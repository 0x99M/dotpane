// Unscramble a word from a built-in list of everyday words. The letters are shuffled until they
// no longer spell the word; solved and skipped words are counted in dash.storage.
// Elements by id, typed loosely: each id is a known element.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const WORDS = `bell bird boat book bulb cake chef city cold corn crow desk drum duck fern film fish
flag fork frog gift glow gold golf harp hawk hill iron jump king kite knot milk mint moon oven park
pony quiz rock roof sock soup swan tank tent town tree wave wind wing yarn yolk zero zinc
apple beach bread brick brush candy chair chalk clock cloud crown dance eagle field flame flute frost
fruit ghost glass globe grape grass horse house juice knife light magic mango maple money mouse music
olive onion paint panda party pearl piano pilot pizza plant queen quilt radio river robot salad scarf
shell spoon storm sugar sweet tiger toast tower train truck uncle voice water whale wheel world zebra
anchor banana basket bridge butter button camera candle carrot castle cherry circle cookie cotton
dinner doctor dragon engine forest friend ginger guitar hammer helmet island jacket jungle kettle
ladder lizard magnet mirror monkey number orange parrot pencil people pepper pillow planet pocket
puzzle rabbit rocket saddle spider square summer tomato turtle violin wallet window winter wizard
yellow balloon blanket cabbage captain chicken compass cupcake diamond dolphin freedom giraffe harmony
holiday iceberg journey kitchen lantern library monster morning mustard octopus orchard pancake
panther penguin picture popcorn pumpkin rainbow science thunder tractor trumpet unicorn volcano
weather whisper airplane alphabet backpack birthday calendar chestnut dinosaur elephant envelope
football fountain hedgehog homework kangaroo keyboard mountain notebook painting pinecone sailboat
sandwich scissors snowball starfish sunshine treasure umbrella vacation`.split(/\s+/);
// Real words with the same letters as one in the list, accepted as answers too.
const ALSO =
  'among beard caned cork finder flog foster platen prides raptor shore softer stoat thicken wrote'.split(
    ' ',
  );
const RANGES = { Any: [4, 8], '4–5 letters': [4, 5], '6 letters': [6, 6], '7–8 letters': [7, 8] };
const sorted = (w) => [...w].sort().join('');

let pool = WORDS;
let word = '';
let letters = [];
let recent = [];
let busy = false;
let stats = { solved: 0, skipped: 0 };

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (Number.isInteger(saved?.solved) && Number.isInteger(saved?.skipped))
  stats = { solved: Math.max(0, saved.solved), skipped: Math.max(0, saved.skipped) };

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Fisher–Yates, again until the letters no longer spell the word.
function scramble(w) {
  const a = [...w];
  do {
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  } while (a.join('') === w);
  return a;
}

function drawLetters(solved) {
  const shown = solved ? [...word] : letters;
  $('letters').replaceChildren(
    ...shown.map((ch) => {
      const span = document.createElement('span');
      span.textContent = ch.toUpperCase();
      return span;
    }),
  );
  $('letters').classList.toggle('solved', solved);
  $('letters').setAttribute(
    'aria-label',
    solved ? `The word: ${word}` : `Scrambled letters: ${shown.join(' ').toUpperCase()}`,
  );
}

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
}

function drawScore() {
  $('score').textContent = `${stats.solved} solved`;
}

function next() {
  busy = false;
  const choices = pool.filter((w) => !recent.includes(w));
  word = choices[Math.floor(Math.random() * choices.length)];
  recent = [word, ...recent].slice(0, Math.min(40, pool.length - 1));
  letters = scramble(word);
  $('length').textContent = `${word.length} letters`;
  $('guess').value = '';
  drawLetters(false);
  say('Unscramble the letters.');
}

function check() {
  if (busy) return;
  const guess = $('guess')
    .value.toLowerCase()
    .replace(/[^a-z]/g, '');
  if (guess === '') {
    say('Type a word first.', 'bad');
    return;
  }
  if (sorted(guess) !== sorted(word)) {
    say('Use each letter shown exactly once.', 'bad');
    return;
  }
  // Another known word with the same letters counts too.
  if (guess !== word && !WORDS.includes(guess) && !ALSO.includes(guess)) {
    say('Not that one. Try again.', 'bad');
    return;
  }
  busy = true;
  word = guess;
  stats.solved += 1;
  save();
  drawScore();
  drawLetters(true);
  say(`Yes! ${word.toUpperCase()}`, 'good');
  setTimeout(next, 1200);
}

function skip() {
  if (busy) return;
  busy = true;
  stats.skipped += 1;
  save();
  drawLetters(true);
  say(`It was ${word.toUpperCase()}.`);
  setTimeout(next, 1600);
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  check();
});
$('shuffle').addEventListener('click', () => {
  if (busy) return;
  letters = scramble(word);
  drawLetters(false);
});
$('skip').addEventListener('click', skip);

function applyProps(props) {
  const [lo, hi] = RANGES[String(props.length)] ?? RANGES.Any;
  pool = WORDS.filter((w) => w.length >= lo && w.length <= hi);
  recent = [];
  next();
}
drawScore();
dash.onProps(applyProps);
applyProps(dash.props);
