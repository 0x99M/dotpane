// Sliding puzzles from 3 × 3 to 6 × 6 with numbers or a picture, a move counter and a timer.
// Shuffles are random but always solvable (parity rule). A game per size, best moves and time
// per size and the last solves are kept in dash.storage.
// Elements by id, typed loosely: each id is a known element.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = [3, 4, 5, 6];

let n = 4;
let tiles = [];
let moves = 0;
let ms = 0; // time banked before the current run
let startedAt = null; // when the clock started running, or null while paused
let tickTimer;
/** @type {Record<string, { tiles: number[], moves: number, ms: number }>} */
let games = {};
/** @type {Record<string, { moves: number, ms: number }>} */
let best = {};
/** @type {{ n: number, moves: number, ms: number, at: number }[]} */
let history = [];

const goalOf = (size) => Array.from({ length: size * size }, (_, i) => (i + 1) % (size * size));
const isSolved = () => tiles.every((v, i) => v === (i + 1) % (n * n));
const elapsed = () => ms + (startedAt === null ? 0 : Date.now() - startedAt);
const count = (v) => Number.isInteger(v) && v >= 0 && v < 1e9;

function solvable(t, size) {
  const nums = t.filter((v) => v !== 0);
  let inversions = 0;
  for (let i = 0; i < nums.length; i += 1)
    for (let j = i + 1; j < nums.length; j += 1) if (nums[i] > nums[j]) inversions += 1;
  if (size % 2 === 1) return inversions % 2 === 0;
  const gapRowFromBottom = size - Math.floor(t.indexOf(0) / size);
  return (inversions + gapRowFromBottom) % 2 === 1;
}

function validGame(g, size) {
  if (!g || !Array.isArray(g.tiles) || g.tiles.length !== size * size) return false;
  if (!count(g.moves) || !count(g.ms)) return false;
  const seen = new Set(g.tiles);
  return (
    seen.size === size * size && goalOf(size).every((v) => seen.has(v)) && solvable(g.tiles, size)
  );
}

// A random order, then one swap of two numbered tiles if the parity says it can't be solved.
function shuffled(size) {
  for (;;) {
    const t = goalOf(size);
    for (let i = t.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [t[i], t[j]] = [t[j], t[i]];
    }
    if (!solvable(t, size)) {
      const [a, b] = t.map((v, i) => (v === 0 ? -1 : i)).filter((i) => i >= 0);
      [t[a], t[b]] = [t[b], t[a]];
    }
    if (!t.every((v, i) => v === (i + 1) % (size * size))) return t;
  }
}

function clock(t) {
  const s = Math.floor(t / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

let saveTimer;
function save() {
  games[n] = { tiles: [...tiles], moves, ms: elapsed() };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('games', games).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function tick() {
  clearTimeout(tickTimer);
  $('time').textContent = clock(elapsed());
  if (startedAt !== null) tickTimer = setTimeout(tick, 1000 - (elapsed() % 1000));
}

function pause() {
  if (startedAt === null) return;
  ms = elapsed();
  startedAt = null;
  tick();
  save();
}

// Tile buttons for the current size, placed with grid-row and grid-column.
/** @type {Map<number, HTMLButtonElement>} */
let buttons = new Map();
function build() {
  buttons = new Map();
  for (let v = 1; v < n * n; v += 1) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tile';
    const label = document.createElement('span');
    label.textContent = String(v);
    button.append(label);
    // In the picture, a tile shows the part of the image that belongs where it goes.
    const home = v - 1;
    const x = n > 1 ? ((home % n) / (n - 1)) * 100 : 0;
    const y = n > 1 ? (Math.floor(home / n) / (n - 1)) * 100 : 0;
    button.style.backgroundSize = `${n * 100}% ${n * 100}%`;
    button.style.backgroundPosition = `${x}% ${y}%`;
    button.addEventListener('click', () => slide(tiles.indexOf(v)));
    buttons.set(v, button);
  }
  $('board').style.setProperty('--n', String(n));
  $('board').setAttribute('aria-label', `Sliding puzzle, ${n} by ${n}`);
  $('board').replaceChildren(...buttons.values());
}

function render() {
  const gap = tiles.indexOf(0);
  let placed = 0;
  tiles.forEach((v, i) => {
    if (v === 0) return;
    const button = buttons.get(v);
    const r = Math.floor(i / n);
    const c = i % n;
    button.style.gridRow = String(r + 1);
    button.style.gridColumn = String(c + 1);
    const home = v === (i + 1) % (n * n);
    if (home) placed += 1;
    button.classList.toggle('home', home);
    const movable = r === Math.floor(gap / n) || c === gap % n;
    button.setAttribute(
      'aria-label',
      `Tile ${v}, row ${r + 1}, column ${c + 1}${movable ? ', can slide' : ''}`,
    );
  });
  $('moves').textContent = String(moves);
  $('time').textContent = clock(elapsed());
  $('placed').textContent = `${placed} of ${n * n - 1} in place`;
  $('meter').style.width = `${(placed / (n * n - 1)) * 100}%`;
  const solved = isSolved();
  $('board').classList.toggle('solved', solved);
  const b = best[n];
  const status = $('status');
  status.classList.toggle('win', solved && moves > 0);
  if (solved && moves > 0) {
    status.textContent = `Solved in ${moves} moves and ${clock(ms)}!`;
  } else if (moves > 0 && startedAt === null) {
    status.textContent = 'Paused. Move a tile to carry on.';
  } else if (b) {
    status.textContent = `Best on ${n} × ${n}: ${b.moves} moves, ${clock(b.ms)}`;
  } else {
    status.textContent = `Put the tiles in order, 1 to ${n * n - 1}.`;
  }
  drawSide();
}

function drawSide() {
  $('best').replaceChildren(
    ...SIZES.map((s) => {
      const tr = document.createElement('tr');
      if (s === n) tr.className = 'now';
      const b = best[s];
      for (const text of [`${s} × ${s}`, b ? String(b.moves) : '–', b ? clock(b.ms) : '–']) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
  $('history').replaceChildren(
    ...history.slice(0, 8).map((h) => {
      const li = document.createElement('li');
      const what = document.createElement('span');
      what.textContent = `${h.n} × ${h.n} · ${h.moves} moves · ${clock(h.ms)}`;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = ago(h.at);
      li.append(what, when);
      return li;
    }),
  );
  $('no-history').hidden = history.length > 0;
}

function won() {
  ms = elapsed();
  startedAt = null;
  clearTimeout(tickTimer);
  const b = best[n];
  const newBest = !b || moves < b.moves || ms < b.ms;
  best[n] = { moves: b ? Math.min(b.moves, moves) : moves, ms: b ? Math.min(b.ms, ms) : ms };
  history = [{ n, moves, ms, at: Date.now() }, ...history].slice(0, 20);
  const tasks = [dash.storage.set('history', history)];
  if (newBest) tasks.push(dash.storage.set('best', best));
  Promise.all(tasks).catch((err) => dash.log('not saved:', err.code ?? err));
}

// Slide every tile between index i and the gap one step towards the gap.
function slide(i) {
  if (i < 0 || isSolved()) return;
  const gap = tiles.indexOf(0);
  const [r, c] = [Math.floor(i / n), i % n];
  const [gr, gc] = [Math.floor(gap / n), gap % n];
  if (r !== gr && c !== gc) return;
  const step = r === gr ? Math.sign(i - gap) : Math.sign(i - gap) * n;
  let at = gap;
  while (at !== i) {
    tiles[at] = tiles[at + step];
    at += step;
    moves += 1;
  }
  tiles[i] = 0;
  if (startedAt === null) {
    startedAt = Date.now();
    tick();
  }
  if (isSolved()) won();
  save();
  render();
}

function newGame() {
  tiles = shuffled(n);
  moves = 0;
  ms = 0;
  startedAt = null;
  tick();
  save();
  render();
}

function open(size) {
  pause();
  n = size;
  $('size').value = String(n);
  const g = games[n];
  build();
  if (validGame(g, n) && !g.tiles.every((v, i) => v === (i + 1) % (n * n))) {
    tiles = [...g.tiles];
    moves = g.moves;
    ms = g.ms;
    startedAt = null;
    tick();
    render();
  } else newGame();
}

function setLook(look) {
  $('look').value = look;
  $('board').classList.toggle('picture', look === 'picture');
  $('goal').hidden = look !== 'picture';
}

document.addEventListener('keydown', (e) => {
  if (/** @type {Element} */ (e.target).closest?.('select')) return;
  const gap = tiles.indexOf(0);
  const r = Math.floor(gap / n);
  const c = gap % n;
  // An arrow moves the tile on the other side of the gap in that direction.
  const from = {
    ArrowLeft: c < n - 1 ? gap + 1 : -1,
    ArrowRight: c > 0 ? gap - 1 : -1,
    ArrowUp: r < n - 1 ? gap + n : -1,
    ArrowDown: r > 0 ? gap - n : -1,
  }[e.key];
  if (from === undefined) return;
  e.preventDefault();
  slide(from);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pause();
    render();
  }
});
$('size').addEventListener('change', () => open(Number($('size').value)));
$('look').addEventListener('change', () => setLook($('look').value));
$('new').addEventListener('click', newGame);

const [savedGames, savedBest, savedHistory] = await Promise.all([
  dash.storage.get('games').catch(() => undefined),
  dash.storage.get('best').catch(() => undefined),
  dash.storage.get('history').catch(() => undefined),
]);
const sg = /** @type {any} */ (savedGames);
const sb = /** @type {any} */ (savedBest);
for (const s of SIZES) {
  if (sg && validGame(sg[s], s)) games[s] = sg[s];
  if (sb && count(sb[s]?.moves) && count(sb[s]?.ms) && sb[s].moves > 0)
    best[s] = { moves: sb[s].moves, ms: sb[s].ms };
}
history = Array.isArray(savedHistory)
  ? savedHistory
      .filter((h) => SIZES.includes(h?.n) && count(h.moves) && count(h.ms) && Number.isFinite(h.at))
      .slice(0, 20)
  : [];

function applyProps(props) {
  const size = Number(String(props.size ?? '').charAt(0));
  setLook(props.look === 'Picture' ? 'picture' : 'numbers');
  open(SIZES.includes(size) ? size : 4);
}
dash.onProps(applyProps);
applyProps(dash.props);
