// A 4 × 4 sliding puzzle: slide the fifteen tiles into order with clicks or the arrow keys.
// The shuffle makes random legal moves from the solved board, so every puzzle can be solved.
// The game in progress and the fewest moves are kept in dash.storage.
const N = 4;
const SOLVED = Array.from({ length: N * N }, (_, i) => (i + 1) % (N * N));
const board = document.getElementById('board');
const movesEl = document.getElementById('moves');
const status = document.getElementById('status');
let tiles = [...SOLVED];
let moves = 0;
let best = null;

// Tiles are N*N - 1 numbers and a 0 for the gap, solvable by the usual parity rule.
function solvable(t) {
  const nums = t.filter((v) => v !== 0);
  let inversions = 0;
  for (let i = 0; i < nums.length; i += 1)
    for (let j = i + 1; j < nums.length; j += 1) if (nums[i] > nums[j]) inversions += 1;
  const gapRowFromBottom = N - Math.floor(t.indexOf(0) / N);
  return (inversions + gapRowFromBottom) % 2 === 1;
}

function validGame(g) {
  if (!g || !Array.isArray(g.tiles) || g.tiles.length !== N * N) return false;
  if (!Number.isInteger(g.moves) || g.moves < 0 || g.moves > 1e6) return false;
  const seen = new Set(g.tiles);
  return seen.size === N * N && SOLVED.every((v) => seen.has(v)) && solvable(g.tiles);
}

const isSolved = () => tiles.every((v, i) => v === SOLVED[i]);

// Random legal moves from the solved board, never undoing the move just made.
function shuffle() {
  tiles = [...SOLVED];
  let gap = tiles.indexOf(0);
  let last = -1;
  for (let step = 0; step < 400 || isSolved(); step += 1) {
    const r = Math.floor(gap / N);
    const c = gap % N;
    const next = [];
    if (r > 0) next.push(gap - N);
    if (r < N - 1) next.push(gap + N);
    if (c > 0) next.push(gap - 1);
    if (c < N - 1) next.push(gap + 1);
    const options = next.filter((i) => i !== last);
    const pick = options[Math.floor(Math.random() * options.length)];
    tiles[gap] = tiles[pick];
    tiles[pick] = 0;
    last = gap;
    gap = pick;
  }
  moves = 0;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('game', { tiles, moves })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

/** @type {Map<number, HTMLButtonElement>} */
const buttons = new Map();
for (let v = 1; v < N * N; v += 1) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile';
  button.textContent = String(v);
  button.addEventListener('click', () => slide(tiles.indexOf(v)));
  buttons.set(v, button);
}
board.replaceChildren(...buttons.values());

function render() {
  const gap = tiles.indexOf(0);
  tiles.forEach((v, i) => {
    if (v === 0) return;
    const button = buttons.get(v);
    const r = Math.floor(i / N);
    const c = i % N;
    button.style.gridRow = String(r + 1);
    button.style.gridColumn = String(c + 1);
    button.classList.toggle('home', v === SOLVED[i]);
    const movable = r === Math.floor(gap / N) || c === gap % N;
    button.setAttribute(
      'aria-label',
      `Tile ${v}, row ${r + 1}, column ${c + 1}${movable ? ', can slide' : ''}`,
    );
  });
  movesEl.textContent = moves === 1 ? '1 move' : `${moves} moves`;
  const solved = isSolved();
  board.classList.toggle('solved', solved);
  status.classList.toggle('win', solved && moves > 0);
  if (solved && moves > 0) status.textContent = `Solved in ${moves} moves!`;
  else if (best !== null) status.textContent = `Fewest moves: ${best}`;
  else status.textContent = 'Put the tiles in order, 1 to 15.';
}

// Slide every tile between index i and the gap one step towards the gap.
function slide(i) {
  if (i < 0 || isSolved()) return;
  const gap = tiles.indexOf(0);
  const [r, c] = [Math.floor(i / N), i % N];
  const [gr, gc] = [Math.floor(gap / N), gap % N];
  if (r !== gr && c !== gc) return;
  const step = r === gr ? Math.sign(i - gap) : Math.sign(i - gap) * N;
  let at = gap;
  while (at !== i) {
    tiles[at] = tiles[at + step];
    at += step;
    moves += 1;
  }
  tiles[i] = 0;
  if (isSolved() && (best === null || moves < best)) {
    best = moves;
    dash.storage.set('best', best).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  render();
  save();
}

document.addEventListener('keydown', (e) => {
  const gap = tiles.indexOf(0);
  const r = Math.floor(gap / N);
  const c = gap % N;
  // An arrow moves the tile on the other side of the gap in that direction.
  const from = {
    ArrowLeft: c < N - 1 ? gap + 1 : -1,
    ArrowRight: c > 0 ? gap - 1 : -1,
    ArrowUp: r < N - 1 ? gap + N : -1,
    ArrowDown: r > 0 ? gap - N : -1,
  }[e.key];
  if (from === undefined) return;
  e.preventDefault();
  slide(from);
});

document.getElementById('shuffle').addEventListener('click', () => {
  shuffle();
  render();
  save();
});

const [savedGame, savedBest] = await Promise.all([
  dash.storage.get('game').catch(() => undefined),
  dash.storage.get('best').catch(() => undefined),
]);
if (Number.isInteger(savedBest) && Number(savedBest) > 0) best = Number(savedBest);
if (validGame(savedGame)) {
  const g = /** @type {any} */ (savedGame);
  tiles = [...g.tiles];
  moves = g.moves;
} else shuffle();
render();
