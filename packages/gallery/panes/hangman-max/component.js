// The word-guessing game with ten themed word lists, your own words and a friend's secret word, three
// levels and hints. The game in progress, the record per list and the last 20 words live in
// dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const LISTS = {
  Animals:
    'badger,beaver,bison,camel,cheetah,chipmunk,coyote,donkey,falcon,ferret,flamingo,gazelle,giraffe,gorilla,hamster,hedgehog,hippo,iguana,jackal,kangaroo,lemur,leopard,lobster,meerkat,narwhal,ostrich,panther,pelican,penguin,raccoon,reindeer,salamander,walrus,wombat',
  'Food and drink':
    'avocado,bagel,biscuit,broccoli,burrito,cabbage,caramel,cashew,cheddar,chutney,cinnamon,coconut,croissant,dumpling,espresso,fudge,granola,hazelnut,lasagna,lemonade,meringue,muffin,noodle,omelette,pancake,popcorn,pretzel,ravioli,risotto,smoothie,spinach,tortilla,waffle,yogurt',
  Countries:
    'argentina,australia,belgium,bolivia,brazil,canada,chile,denmark,egypt,estonia,ethiopia,finland,greece,iceland,indonesia,ireland,jamaica,japan,kenya,malaysia,mexico,mongolia,morocco,nepal,new zealand,norway,peru,portugal,south africa,sweden,thailand,tunisia,uruguay,vietnam',
  'World cities':
    'amsterdam,athens,bangkok,barcelona,berlin,bogota,budapest,buenos aires,cairo,cape town,dublin,edinburgh,havana,helsinki,istanbul,jakarta,kyoto,lagos,lisbon,madrid,marrakesh,melbourne,montreal,mumbai,nairobi,oslo,prague,reykjavik,santiago,seoul,singapore,stockholm,toronto,vienna',
  Science:
    'atom,bacteria,catalyst,chromosome,crystal,electron,element,enzyme,equation,evolution,fossil,friction,galaxy,gene,gravity,habitat,hydrogen,isotope,laser,magnet,microscope,molecule,neutron,nucleus,orbit,oxygen,particle,photon,plasma,protein,quantum,telescope,velocity,voltage',
  Sports:
    'archery,badminton,baseball,biathlon,bowling,boxing,canoeing,cricket,croquet,curling,cycling,diving,fencing,football,golf,gymnastics,handball,hockey,judo,karate,lacrosse,marathon,netball,polo,rowing,rugby,sailing,skating,skiing,squash,surfing,tennis,triathlon,volleyball',
  Music:
    'accordion,anthem,ballad,banjo,baritone,bassoon,cello,chorus,clarinet,concerto,cymbal,harmonica,harmony,harp,lullaby,lyrics,mandolin,melody,metronome,oboe,orchestra,piano,piccolo,quartet,rhythm,saxophone,sonata,soprano,symphony,tambourine,tempo,trombone,ukulele,xylophone',
  Jobs: 'architect,astronaut,baker,barber,carpenter,cashier,chemist,dentist,designer,detective,editor,electrician,engineer,farmer,firefighter,florist,gardener,geologist,historian,journalist,lawyer,librarian,mechanic,musician,nurse,pharmacist,photographer,pilot,plumber,professor,sailor,surgeon,tailor,translator',
  Nature:
    'avalanche,blizzard,boulder,canyon,cavern,cliff,coral reef,delta,desert,drizzle,estuary,fjord,geyser,glacier,hurricane,iceberg,lagoon,meadow,monsoon,oasis,peninsula,prairie,rainforest,savanna,sunrise,thunder,tornado,tundra,valley,volcano,waterfall,wetland,wildfire,woodland',
  'Around the house':
    'armchair,attic,bathtub,blanket,bookshelf,carpet,ceiling,chimney,colander,cupboard,curtain,cushion,doorbell,drawer,dustpan,fireplace,freezer,hallway,kettle,ladder,lampshade,mailbox,mattress,microwave,mirror,pantry,pillow,radiator,staircase,teapot,toaster,wardrobe,window,workbench',
};
const CATEGORIES = Object.keys(LISTS);
const WORDS = Object.fromEntries(CATEGORIES.map((c) => [c, LISTS[c].split(',')]));
const CHOICES = ['Mixed', ...CATEGORIES, 'My words'];
const LEVELS = {
  Easy: { lives: 8, ends: true, hints: true },
  Normal: { lives: 6, ends: false, hints: true },
  Hard: { lives: 4, ends: false, hints: false },
};
const RECORD_ROWS = [...CATEGORIES, 'My words', "Friend's word"];
const WORD_RE = /^[a-z](?:[a-z]| (?! ))*[a-z]$/u;
const isWord = (w) => typeof w === 'string' && w.length >= 3 && w.length <= 24 && WORD_RE.test(w);

// Storage holds only what this pane wrote, but it is still checked field by field.
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedStats = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
let record = {};
for (const row of RECORD_ROWS) {
  const r = savedStats?.lists?.[row];
  record[row] = { won: count(r?.won), played: count(r?.played), best: count(r?.best) };
  record[row].won = Math.min(record[row].won, record[row].played);
}
let streak = count(savedStats?.streak);
let bestStreak = count(savedStats?.best);
const savedRecent = await dash.storage.get('recent').catch(() => undefined);
let recent = (Array.isArray(savedRecent) ? savedRecent : [])
  .filter(
    (g) =>
      isWord(g?.word) &&
      RECORD_ROWS.includes(g.list) &&
      g.level in LEVELS &&
      typeof g.won === 'boolean' &&
      Number.isInteger(g.misses),
  )
  .slice(0, 20);
const savedPrefs = /** @type {any} */ (await dash.storage.get('prefs').catch(() => undefined));

function restore(v) {
  if (!isWord(v?.word) || !RECORD_ROWS.includes(v.list) || !(v.level in LEVELS)) return null;
  if (typeof v.guessed !== 'string' || !/^[a-z]{0,26}$/u.test(v.guessed)) return null;
  if (typeof v.hinted !== 'string' || !/^[a-z]{0,26}$/u.test(v.hinted)) return null;
  return {
    word: v.word,
    list: v.list,
    level: v.level,
    guessed: [...new Set(v.guessed)],
    hinted: [...new Set(v.hinted)].filter((l) => v.word.includes(l)),
  };
}

let myWords = [];
let category = CHOICES.includes(savedPrefs?.category) ? savedPrefs.category : 'Mixed';
let level = savedPrefs?.level in LEVELS ? savedPrefs.level : 'Normal';
let game = restore(await dash.storage.get('game').catch(() => undefined));
let lastWords = [];
let newArmed = 0;
let resetArmed = 0;
let firstProps = true;

const letters = (word) => [...new Set(word.replace(/ /gu, ''))];
const lives = () => LEVELS[game.level].lives;
const wrong = () => game.guessed.filter((l) => !game.word.includes(l));
const used = () => wrong().length + game.hinted.length;
const isWon = () => letters(game.word).every((l) => game.guessed.includes(l));
const isLost = () => !isWon() && used() >= lives();
const isOver = () => isWon() || isLost();

function pool(choice) {
  if (choice === 'My words') return myWords.map((w) => ({ word: w, list: 'My words' }));
  const cats = choice === 'Mixed' ? CATEGORIES : [choice];
  return cats.flatMap((c) => WORDS[c].map((w) => ({ word: w, list: c })));
}

function startWith(word, list) {
  const g = { word, list, level, guessed: [], hinted: [] };
  if (LEVELS[level].ends) {
    const ls = word.replace(/ /gu, '');
    g.guessed = [...new Set([ls[0], ls[ls.length - 1]])];
  }
  return g;
}

function pick() {
  let options = pool(category);
  if (!options.length) options = pool('Mixed');
  const fresh = options.filter((o) => !lastWords.includes(o.word));
  if (fresh.length) options = fresh;
  const choice = options[Math.floor(Math.random() * options.length)];
  lastWords = [choice.word, ...lastWords].slice(0, 60);
  return startWith(choice.word, choice.list);
}

const warn = (err) => dash.log('not saved:', err.code ?? err);
function save() {
  if (isOver()) dash.storage.remove('game').catch(warn);
  else
    dash.storage
      .set('game', { ...game, guessed: game.guessed.join(''), hinted: game.hinted.join('') })
      .catch(warn);
}
function saveRecord() {
  dash.storage
    .set('stats', { lists: record, streak, best: bestStreak })
    .then(() => dash.storage.set('recent', recent))
    .catch(warn);
}
function savePrefs() {
  dash.storage.set('prefs', { category, level }).catch(warn);
}

function finish(won) {
  const row = record[game.list];
  row.played += 1;
  if (won) {
    row.won += 1;
    streak += 1;
    bestStreak = Math.max(bestStreak, streak);
    // Best streak per list: the run of wins in this list among the recent words, this one included.
    let run = 1;
    for (const g of recent) {
      if (g.list !== game.list) continue;
      if (!g.won) break;
      run += 1;
    }
    row.best = Math.max(row.best, run);
  } else streak = 0;
  recent = [
    {
      word: game.word,
      list: game.list,
      level: game.level,
      won,
      misses: wrong().length,
      hints: game.hinted.length,
    },
    ...recent,
  ].slice(0, 20);
  saveRecord();
}

// The board ----------------------------------------------------------------------------------
const keys = [...'abcdefghijklmnopqrstuvwxyz'].map((letter) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = letter;
  button.addEventListener('click', () => guess(letter));
  return button;
});
$('keys').replaceChildren(...keys);
const parts = [...document.querySelectorAll('.body .part')];

function fillSelect(select, options) {
  select.replaceChildren(
    ...options.map((o) => {
      const option = document.createElement('option');
      option.value = o;
      option.textContent = o;
      return option;
    }),
  );
}
fillSelect($('category'), CHOICES);
fillSelect($('level'), Object.keys(LEVELS));

function renderGame() {
  const won = isWon();
  const lost = isLost();
  const pane = document.querySelector('.pane');
  pane.classList.toggle('won', won);
  pane.classList.toggle('lost', lost);
  const total = lives();
  const spent = Math.min(used(), total);
  // The figure has six strokes; with more or fewer lives they are spread over the misses.
  const strokes = lost ? 6 : Math.floor((spent * 6) / total);
  parts.forEach((part, i) => part.classList.toggle('on', i < strokes));
  $('figure').setAttribute(
    'aria-label',
    spent ? `Drawing, ${spent} of ${total} misses used` : 'Drawing, no strokes yet',
  );

  $('tag').textContent = `${game.list} · ${game.level}`;
  const word = [...game.word].map((l) => {
    const span = document.createElement('span');
    if (l === ' ') {
      span.className = 'gap';
      span.textContent = ' ';
      return span;
    }
    const shown = game.guessed.includes(l);
    span.textContent = shown || lost ? l : ' ';
    if (!shown && lost) span.className = 'missed';
    else if (game.hinted.includes(l)) span.className = 'hinted';
    return span;
  });
  $('word').replaceChildren(...word);
  $('word').setAttribute(
    'aria-label',
    `Word: ${[...game.word]
      .map((l) => (l === ' ' ? 'space' : game.guessed.includes(l) || lost ? l : 'blank'))
      .join(' ')}`,
  );
  $('lives').replaceChildren(
    ...Array.from({ length: total }, (_, i) => {
      const dot = document.createElement('span');
      if (i < spent) dot.className = 'used';
      return dot;
    }),
  );
  const missed = wrong();
  const hintText = game.hinted.length
    ? ` · ${game.hinted.length} ${game.hinted.length === 1 ? 'hint' : 'hints'}`
    : '';
  $('misses').textContent =
    (missed.length ? `Misses: ${missed.join(' ')}` : 'No misses yet') + hintText;

  keys.forEach((button) => {
    const l = button.textContent;
    const done = game.guessed.includes(l);
    button.className = done ? (game.word.includes(l) ? 'hit' : 'miss') : '';
    button.disabled = done || won || lost;
    button.setAttribute(
      'aria-label',
      `${l.toUpperCase()}${done ? (game.word.includes(l) ? ', in the word' : ', not in the word') : ''}`,
    );
  });

  const left = total - spent;
  const status = $('status');
  if (won) status.textContent = `Got it! ${streak > 1 ? `${streak} in a row` : 'Well done'}`;
  else if (lost) status.textContent = `Out of misses — it was “${game.word}”`;
  else status.textContent = `${left} ${left === 1 ? 'miss' : 'misses'} left`;
  const hint = $('hint');
  hint.disabled = won || lost || !LEVELS[game.level].hints || left <= 1;
  hint.title = LEVELS[game.level].hints
    ? 'Show one letter, for the cost of a miss'
    : 'No hints on Hard';
}

function renderRecord() {
  const rows = RECORD_ROWS.filter((r) => record[r].played > 0);
  $('record').replaceChildren(
    ...rows.map((r) => {
      const tr = document.createElement('tr');
      if (r === game.list) tr.className = 'now';
      for (const v of [r, record[r].won, record[r].played, record[r].best]) {
        const td = document.createElement('td');
        td.textContent = String(v);
        if (v === r) td.title = r;
        tr.append(td);
      }
      return tr;
    }),
  );
  $('no-record').hidden = rows.length > 0;
  const played = RECORD_ROWS.reduce((n, r) => n + record[r].played, 0);
  const won = RECORD_ROWS.reduce((n, r) => n + record[r].won, 0);
  $('summary').textContent = played
    ? `Won ${won} of ${played} (${Math.round((won / played) * 100)}%) · streak ${streak}, best ${bestStreak}`
    : 'Your record will show here';
  $('recent').replaceChildren(
    ...recent.map((g) => {
      const li = document.createElement('li');
      const r = document.createElement('span');
      r.className = `r ${g.won ? 'won' : 'lost'}`;
      r.textContent = g.won ? 'W' : 'L';
      const w = document.createElement('span');
      w.className = 'w';
      w.textContent = g.word;
      const info = document.createElement('span');
      info.className = 'info';
      const extra = g.hints ? `, ${g.hints} hint${g.hints === 1 ? '' : 's'}` : '';
      info.textContent = `${g.misses} ${g.misses === 1 ? 'miss' : 'misses'}${extra}`;
      info.title = `${g.list} · ${g.level}`;
      li.append(r, w, info);
      return li;
    }),
  );
  $('reset').hidden = played === 0;
}

function render() {
  $('category').value = category;
  $('level').value = level;
  renderGame();
  renderRecord();
}

// Play -------------------------------------------------------------------------------------
function guess(letter) {
  if (isOver() || game.guessed.includes(letter)) return;
  game.guessed.push(letter);
  if (isWon()) finish(true);
  else if (isLost()) finish(false);
  save();
  render();
}

function hint() {
  if (isOver() || !LEVELS[game.level].hints || lives() - used() <= 1) return;
  const hidden = letters(game.word).filter((l) => !game.guessed.includes(l));
  if (!hidden.length) return;
  const l = hidden[Math.floor(Math.random() * hidden.length)];
  game.hinted.push(l);
  game.guessed.push(l);
  if (isWon()) finish(true);
  save();
  render();
}

// Starting over in the middle of a word counts as a loss, after a second press.
function giveUp(again) {
  const started = game.guessed.length > (LEVELS[game.level].ends ? 2 : 0);
  if (!started || isOver()) return true;
  if (Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = again;
    return false;
  }
  newArmed = 0;
  finish(false);
  return true;
}

function newGame() {
  if (!giveUp('Press New again to give up this word')) return;
  game = pick();
  save();
  render();
}

function openFriend(open) {
  $('friend-form').hidden = !open;
  $('friend').setAttribute('aria-expanded', String(open));
  $('friend-note').textContent = '';
  $('secret').value = '';
  if (open) $('secret').focus();
}

$('friend-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const word = String($('secret').value).trim().toLowerCase().replace(/\s+/gu, ' ');
  if (!isWord(word)) {
    $('friend-note').textContent = 'Use 3 to 24 letters; single spaces between words are fine.';
    return;
  }
  if (!giveUp('Press Start again to give up the current word')) return;
  game = startWith(word, "Friend's word");
  openFriend(false);
  save();
  render();
});

$('hint').addEventListener('click', hint);
$('new').addEventListener('click', newGame);
$('friend').addEventListener('click', () => openFriend($('friend-form').hidden));
$('friend-cancel').addEventListener('click', () => openFriend(false));
$('category').addEventListener('change', () => {
  category = $('category').value;
  savePrefs();
  if (!game.guessed.length || isOver()) newGame();
  else render();
});
$('level').addEventListener('change', () => {
  level = $('level').value;
  savePrefs();
  const fresh = game.guessed.length === (LEVELS[game.level].ends ? 2 : 0);
  if (fresh || isOver()) {
    game = startWith(game.word, game.list);
    save();
  }
  render();
});
$('reset').addEventListener('click', () => {
  if (Date.now() > resetArmed) {
    resetArmed = Date.now() + 3000;
    $('reset').textContent = 'Click again to clear';
    $('reset').classList.add('armed');
    setTimeout(() => {
      $('reset').textContent = 'Clear record';
      $('reset').classList.remove('armed');
    }, 3000);
    return;
  }
  resetArmed = 0;
  for (const row of RECORD_ROWS) record[row] = { won: 0, played: 0, best: 0 };
  streak = 0;
  bestStreak = 0;
  recent = [];
  saveRecord();
  render();
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const target = /** @type {Element} */ (e.target);
  if (target?.closest?.('input, select, form')) return;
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
  myWords = (Array.isArray(props.words) ? props.words : [])
    .map((w) => String(w).trim().toLowerCase().replace(/\s+/gu, ' '))
    .filter(isWord)
    .slice(0, 50);
  // Settings set the list and level the first time and whenever they change; the pane's own
  // choices are remembered in between.
  if (!firstProps || !savedPrefs) {
    category = CHOICES.includes(props.category) ? props.category : 'Mixed';
    level = props.level in LEVELS ? props.level : 'Normal';
  }
  firstProps = false;
  if (!game) {
    game = pick();
    save();
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
