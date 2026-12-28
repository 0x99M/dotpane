// Timed anagram rounds from a built-in word list: hints, streak bonuses, +3 s per solve, a round
// summary, best score per setting and a chart of recent rounds, kept in dash.storage. The clock
// starts only when you press Start and pauses while the pane is hidden.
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
const RANGES = { Mixed: [4, 8], '4–5 letters': [4, 5], '6 letters': [6, 6], '7–8 letters': [7, 8] };
const DURATIONS = { '1 minute': 60, '90 seconds': 90, '2 minutes': 120, '3 minutes': 180 };
const sorted = (w) => [...w].sort().join('');
const ok = (v) => Number.isInteger(v) && v >= 0 && v < 1e9;

let stats = { rounds: 0, words: 0, bestStreak: 0, best: {}, last: [] };
const saved = /** @type {any} */ (await dash.storage.get('sprint').catch(() => undefined));
if (saved && typeof saved === 'object') {
  const best = {};
  if (saved.best && typeof saved.best === 'object')
    for (const [k, v] of Object.entries(saved.best))
      if (/^\d+\|[^|]{1,20}$/.test(k) && ok(v)) best[k] = v;
  stats = {
    rounds: ok(saved.rounds) ? saved.rounds : 0,
    words: ok(saved.words) ? saved.words : 0,
    bestStreak: ok(saved.bestStreak) ? saved.bestStreak : 0,
    best,
    last: Array.isArray(saved.last)
      ? saved.last.filter((r) => ok(r?.s) && typeof r.k === 'string').slice(-12)
      : [],
  };
}

// The round in play.
let pool = WORDS;
let word = '';
let letters = [];
let hints = 0;
let score = 0;
let streak = 0;
let topStreak = 0;
let solved = [];
let missed = [];
let recent = [];
let deadline = 0;
let left = 0; // milliseconds left while paused
let total = 90000;
let playing = false;
let busy = false;
let timer;

const settingKey = () => `${$('duration').value}|${$('length').value}`;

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

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
}

// Mark each tile used by a letter of the answer, left to right.
function drawTiles() {
  const typed = [
    ...$('guess')
      .value.toLowerCase()
      .replace(/[^a-z]/g, ''),
  ];
  const used = new Set();
  for (const ch of typed) {
    const i = letters.findIndex((l, k) => l === ch && !used.has(k));
    if (i >= 0) used.add(i);
  }
  $('tiles').replaceChildren(
    ...letters.map((ch, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `tile${used.has(i) ? ' used' : ''}`;
      button.textContent = ch.toUpperCase();
      button.setAttribute('aria-label', `${ch.toUpperCase()}${used.has(i) ? ', used' : ''}`);
      button.addEventListener('click', () => {
        if (busy || used.has(i)) return;
        $('guess').value += ch;
        drawTiles();
        $('guess').focus();
      });
      return button;
    }),
  );
  $('tiles').classList.remove('solved');
}

function drawHud() {
  $('score').textContent = String(score);
  $('streak').textContent = String(streak);
  $('hint').disabled = hints >= word.length - 1;
}

function next() {
  busy = false;
  const choices = pool.filter((w) => !recent.includes(w));
  word = choices[Math.floor(Math.random() * choices.length)];
  recent = [word, ...recent].slice(0, Math.min(60, pool.length - 1));
  letters = scramble(word);
  hints = 0;
  $('guess').value = '';
  drawTiles();
  drawHud();
  say(`${word.length} letters`);
  $('guess').focus();
}

function tick() {
  clearTimeout(timer);
  const ms = deadline - Date.now();
  $('clock').textContent = clock(ms);
  $('clock').classList.toggle('low', ms <= 10000);
  $('timebar').style.width = `${Math.max(0, Math.min(1, ms / total)) * 100}%`;
  if (ms <= 0) end();
  else timer = setTimeout(tick, 200);
}

function start() {
  pool = WORDS.filter((w) => {
    const [lo, hi] = RANGES[$('length').value] ?? RANGES.Mixed;
    return w.length >= lo && w.length <= hi;
  });
  total = Number($('duration').value) * 1000;
  deadline = Date.now() + total;
  score = 0;
  streak = 0;
  topStreak = 0;
  solved = [];
  missed = [];
  playing = true;
  $('lobby').hidden = true;
  $('play').hidden = false;
  next();
  tick();
}

function check() {
  if (busy || !playing) return;
  const guess = $('guess')
    .value.toLowerCase()
    .replace(/[^a-z]/g, '');
  if (guess === '') return;
  if (sorted(guess) !== sorted(word)) {
    say('Use each letter exactly once.', 'bad');
    return;
  }
  if (guess !== word && !WORDS.includes(guess) && !ALSO.includes(guess)) {
    say('Not that one. Try again.', 'bad');
    return;
  }
  busy = true;
  word = guess;
  streak += 1;
  topStreak = Math.max(topStreak, streak);
  const points = Math.max(5, word.length * 10 - hints * word.length * 2);
  const bonus = Math.min(50, (streak - 1) * 5);
  score += points + bonus;
  solved.push(word);
  deadline += 3000;
  drawHud();
  $('tiles').classList.add('solved');
  say(`${guess.toUpperCase()} +${points}${bonus > 0 ? ` +${bonus} streak` : ''}, +3 s`, 'good');
  setTimeout(() => {
    if (playing) next();
  }, 700);
}

function hint() {
  if (busy || !playing || hints >= word.length - 1) return;
  hints += 1;
  $('guess').value = word.slice(0, hints);
  drawTiles();
  drawHud();
  say(`Starts with ${word.slice(0, hints).toUpperCase()}`);
  $('guess').focus();
}

function skip() {
  if (busy || !playing) return;
  busy = true;
  streak = 0;
  missed.push(word);
  drawHud();
  say(`It was ${word.toUpperCase()}.`);
  setTimeout(() => {
    if (playing) next();
  }, 900);
}

function end() {
  if (!playing) return;
  playing = false;
  clearTimeout(timer);
  if (!solved.includes(word) && !missed.includes(word)) missed.push(word);
  const key = settingKey();
  const before = stats.best[key];
  const isBest = score > 0 && (before === undefined || score > before);
  if (isBest) stats.best[key] = score;
  stats.rounds += 1;
  stats.words += solved.length;
  stats.bestStreak = Math.max(stats.bestStreak, topStreak);
  stats.last = [...stats.last, { s: score, k: key, at: Date.now() }].slice(-12);
  dash.storage.set('sprint', stats).catch((err) => dash.log('not saved:', err.code ?? err));

  const n = solved.length;
  $('result-head').textContent =
    `${isBest ? 'New best! ' : ''}${score} points · ${n} ${n === 1 ? 'word' : 'words'} · best streak ${topStreak}`;
  $('result-words').replaceChildren(
    ...[...solved.map((w) => [w, '']), ...missed.map((w) => [w, 'missed'])].map(([w, cls]) => {
      const li = document.createElement('li');
      li.textContent = w;
      if (cls) {
        li.className = cls;
        li.setAttribute('aria-label', `${w}, missed`);
      }
      return li;
    }),
  );
  $('result').hidden = false;
  $('play').hidden = true;
  $('lobby').hidden = false;
  drawLobby();
  $('start').textContent = 'Play again';
  $('start').focus();
}

function drawLobby() {
  const best = stats.best[settingKey()];
  $('best').textContent = best === undefined ? '–' : String(best);
  $('best-streak').textContent = String(stats.bestStreak);
  $('rounds').textContent = String(stats.rounds);
  $('words').textContent = String(stats.words);
  const last = stats.last;
  const top = Math.max(1, ...last.map((r) => r.s));
  const w = 240 / 12;
  const ns = 'http://www.w3.org/2000/svg';
  $('chart').replaceChildren(
    ...last.map((r, i) => {
      const rect = document.createElementNS(ns, 'rect');
      const h = Math.max(2, (r.s / top) * 56);
      rect.setAttribute('x', String(i * w + 2));
      rect.setAttribute('width', String(w - 4));
      rect.setAttribute('y', String(60 - h));
      rect.setAttribute('height', String(h));
      if (r.s === top) rect.setAttribute('class', 'top');
      return rect;
    }),
  );
  $('chart').setAttribute(
    'aria-label',
    last.length
      ? `Scores of your last ${last.length} rounds: ${last.map((r) => r.s).join(', ')}`
      : 'No rounds yet',
  );
  $('chart-note').textContent = last.length
    ? `Last ${last.length} ${last.length === 1 ? 'round' : 'rounds'}, top ${top}`
    : 'Your recent rounds show here.';
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  check();
});
$('guess').addEventListener('input', () => {
  if (playing) drawTiles();
});
$('start').addEventListener('click', start);
$('hint').addEventListener('click', hint);
$('skip').addEventListener('click', skip);
$('stop').addEventListener('click', end);
$('clear').addEventListener('click', () => {
  $('guess').value = '';
  drawTiles();
  $('guess').focus();
});
$('shuffle').addEventListener('click', () => {
  if (busy || !playing) return;
  letters = scramble(word);
  drawTiles();
});
$('duration').addEventListener('change', drawLobby);
$('length').addEventListener('change', drawLobby);
document.addEventListener('visibilitychange', () => {
  if (!playing) return;
  if (document.hidden) {
    left = deadline - Date.now();
    clearTimeout(timer);
  } else {
    deadline = Date.now() + left;
    tick();
  }
});

function applyProps(props) {
  if (playing) return;
  $('duration').value = String(DURATIONS[String(props.duration)] ?? 90);
  $('length').value = RANGES[String(props.length)] ? String(props.length) : 'Mixed';
  drawLobby();
}
dash.onProps(applyProps);
applyProps(dash.props);
