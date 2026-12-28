// Memory with five board sizes, emoji, shape or letter cards, a running clock and a two-player
// hot-seat mode. Solo bests (moves, time, games) per size and the duel tally live in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = {
  '4 × 3': [4, 3],
  '4 × 4': [4, 4],
  '5 × 4': [5, 4],
  '6 × 5': [6, 5],
  '6 × 6': [6, 6],
};
const MODES = ['Solo', 'Two players'];
const EMOJI = [
  ['🍎', 'apple'],
  ['🦊', 'fox'],
  ['🌙', 'moon'],
  ['🚀', 'rocket'],
  ['🐸', 'frog'],
  ['🍋', 'lemon'],
  ['🎈', 'balloon'],
  ['🌵', 'cactus'],
  ['🐙', 'octopus'],
  ['🍩', 'doughnut'],
  ['⚽', 'ball'],
  ['🎸', 'guitar'],
  ['🦉', 'owl'],
  ['🌻', 'sunflower'],
  ['🐢', 'turtle'],
  ['🍇', 'grapes'],
  ['🔑', 'key'],
  ['⛵', 'sailboat'],
];
const SHAPES = [
  ['●', 'circle'],
  ['▲', 'triangle'],
  ['■', 'square'],
  ['◆', 'diamond'],
  ['★', 'star'],
  ['♥', 'heart'],
  ['♠', 'spade'],
  ['♣', 'club'],
  ['✚', 'cross'],
  ['✖', 'times sign'],
  ['⬟', 'pentagon'],
  ['⬢', 'hexagon'],
  ['☾', 'crescent'],
  ['✿', 'flower'],
  ['♪', 'note'],
  ['⚑', 'flag'],
  ['➜', 'arrow'],
  ['☂', 'umbrella'],
].map(([g, n], i) => [g, n, `c${i % 6}`]);
const LETTERS = 'ABCDEFGHJKLMNPRSTW'.split('').map((l) => [l, `letter ${l}`]);
const THEMES = { Emoji: EMOJI, Shapes: SHAPES, Letters: LETTERS };

function valid(v, max) {
  return Number.isInteger(v) && v >= 0 && v <= max ? v : null;
}
const savedStats = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
const stats = {};
for (const key of Object.keys(SIZES)) {
  const s = savedStats?.[key];
  stats[key] = {
    best: valid(s?.best, 9999),
    time: valid(s?.time, 359999),
    played: valid(s?.played, 1e6) ?? 0,
  };
}
const savedDuel = /** @type {any} */ (await dash.storage.get('duel').catch(() => undefined));
const tally = {
  wins: [valid(savedDuel?.wins?.[0], 1e6) ?? 0, valid(savedDuel?.wins?.[1], 1e6) ?? 0],
  draws: valid(savedDuel?.draws, 1e6) ?? 0,
};

let size = '4 × 4';
let theme = 'Emoji';
let mode = 'Solo';
let names = ['Player 1', 'Player 2'];
let cols = 4;
let cards = []; // { glyph, name, cls, up, done, by }
let open = [];
let moves = 0;
let found = 0;
let focus = 0;
let turn = 0;
let pairs = [0, 0];
let started = 0;
let finished = false;
let hideTimer;
let clockTimer;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const clockText = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const elapsed = () => (started === 0 ? 0 : Math.floor((Date.now() - started) / 1000));

function tick() {
  $('clock').textContent = clockText(elapsed());
}

function options(select, list, value) {
  select.replaceChildren(
    ...list.map((v) => {
      const o = document.createElement('option');
      o.textContent = v;
      return o;
    }),
  );
  select.value = value;
}

function label(card, i) {
  const where = `row ${Math.floor(i / cols) + 1}, column ${(i % cols) + 1}`;
  if (card.done) return `${card.name}, matched, ${where}`;
  return card.up ? `${card.name}, ${where}` : `Hidden card, ${where}`;
}

function drawBests() {
  $('bests').replaceChildren(
    ...Object.keys(SIZES).map((key) => {
      const s = stats[key];
      const tr = document.createElement('tr');
      if (key === size) tr.className = 'now';
      for (const text of [
        key,
        s.best === null ? '–' : String(s.best),
        s.time === null ? '–' : clockText(s.time),
        String(s.played),
      ]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
}

function drawDuel() {
  $('duel').hidden = mode !== 'Two players';
  for (const p of [0, 1]) {
    const el = $(`p${p}`);
    el.querySelector('b').textContent = names[p];
    el.querySelector('span').textContent = `${pairs[p]} ${pairs[p] === 1 ? 'pair' : 'pairs'}`;
    el.classList.toggle('turn', !finished && p === turn);
  }
  $('tally').textContent =
    `Wins: ${names[0]} ${tally.wins[0]}, ${names[1]} ${tally.wins[1]}, draws ${tally.draws}`;
}

function draw() {
  const buttons = $('board').children;
  cards.forEach((card, i) => {
    const b = buttons[i];
    b.textContent = card.up || card.done ? card.glyph : '';
    b.className = `card${card.up ? ' up' : ''}${card.done ? ` done by${card.by}` : ''}${
      (card.up || card.done) && card.cls ? ` ${card.cls}` : ''
    }`;
    b.setAttribute('aria-label', label(card, i));
    b.tabIndex = i === focus ? 0 : -1;
  });
  $('moves').textContent = `Moves ${moves}`;
  drawDuel();
}

function deal() {
  clearTimeout(hideTimer);
  clearInterval(clockTimer);
  const [c, r] = SIZES[size];
  cols = c;
  const set = THEMES[theme].slice(0, (c * r) / 2);
  cards = shuffle([...set, ...set]).map(([glyph, name, cls]) => ({
    glyph,
    name,
    cls: cls ?? '',
    up: false,
    done: false,
    by: 0,
  }));
  open = [];
  moves = 0;
  found = 0;
  turn = 0;
  pairs = [0, 0];
  started = 0;
  finished = false;
  focus = 0;
  $('board').style.gridTemplateColumns = `repeat(${c}, 1fr)`;
  $('board').style.gridTemplateRows = `repeat(${r}, 1fr)`;
  $('board').replaceChildren(
    ...cards.map((_, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'gridcell');
      b.addEventListener('click', () => flip(i));
      b.addEventListener('focus', () => {
        focus = i;
      });
      return b;
    }),
  );
  $('status').textContent = mode === 'Solo' ? 'Find the pairs' : `${names[0]} starts`;
  tick();
  draw();
  drawBests();
}

function save(key, value) {
  dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
}

function finish() {
  finished = true;
  clearInterval(clockTimer);
  const secs = elapsed();
  tick();
  if (mode === 'Solo') {
    const s = stats[size];
    const records = [];
    if (s.best === null || moves < s.best) {
      s.best = moves;
      records.push('fewest moves');
    }
    if (s.time === null || secs < s.time) {
      s.time = secs;
      records.push('fastest time');
    }
    s.played += 1;
    save('stats', stats);
    $('status').textContent = records.length
      ? `New best: ${records.join(' and ')}!`
      : `Done in ${moves} moves`;
  } else {
    let text = 'A draw';
    if (pairs[0] === pairs[1]) tally.draws += 1;
    else {
      const w = pairs[0] > pairs[1] ? 0 : 1;
      tally.wins[w] += 1;
      text = `${names[w]} wins ${pairs[w]}–${pairs[1 - w]}`;
    }
    save('duel', tally);
    $('status').textContent = text;
  }
  draw();
  drawBests();
}

function hideOpen() {
  clearTimeout(hideTimer);
  for (const i of open) cards[i].up = false;
  open = [];
  draw();
}

function flip(i) {
  const card = cards[i];
  if (finished || card.done || card.up) return;
  if (open.length === 2) hideOpen();
  if (started === 0) {
    started = Date.now();
    clockTimer = setInterval(tick, 1000);
  }
  card.up = true;
  open.push(i);
  if (open.length < 2) {
    draw();
    return;
  }
  moves += 1;
  const [a, b] = open;
  if (cards[a].glyph === cards[b].glyph) {
    for (const j of open) Object.assign(cards[j], { done: true, up: false, by: turn });
    open = [];
    found += 1;
    pairs[turn] += 1;
    if (found === cards.length / 2) {
      finish();
      return;
    }
    $('status').textContent =
      mode === 'Solo' ? `Pair ${found} of ${cards.length / 2}` : `Pair! ${names[turn]} again`;
    draw();
    return;
  }
  draw();
  for (const j of open) $('board').children[j].classList.add('miss');
  if (mode === 'Two players') {
    turn = 1 - turn;
    $('status').textContent = `No pair. ${names[turn]}'s turn`;
  } else $('status').textContent = 'Not a pair';
  drawDuel();
  hideTimer = setTimeout(hideOpen, 900);
}

$('board').addEventListener('keydown', (e) => {
  const moveBy = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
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
for (const id of ['size', 'theme', 'mode'])
  $(id).addEventListener('change', () => {
    size = $('size').value;
    theme = $('theme').value;
    mode = $('mode').value;
    deal();
  });

function pick(value, list, fallback) {
  const v = String(value);
  return list.includes(v) ? v : fallback;
}

function applyProps(props) {
  size = pick(props.size, Object.keys(SIZES), '4 × 4');
  theme = pick(props.theme, Object.keys(THEMES), 'Emoji');
  mode = pick(props.mode, MODES, 'Solo');
  names = [props.player1, props.player2].map((n, i) => {
    const s = String(n ?? '')
      .trim()
      .slice(0, 24);
    return s || `Player ${i + 1}`;
  });
  options($('size'), Object.keys(SIZES), size);
  options($('theme'), Object.keys(THEMES), theme);
  options($('mode'), MODES, mode);
  deal();
}
dash.onProps(applyProps);
applyProps(dash.props);
