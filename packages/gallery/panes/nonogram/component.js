// A 10×10 picture logic puzzle made in the pane: a random picture is kept only when its row and
// column clues lead to it one line at a time, so there is exactly one solution and no guessing.
// The puzzle in progress is kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const N = 10;

// Every way to lay the clue's blocks along a line that agrees with `known` (-1 unknown, 0 empty,
// 1 filled). Returns, per cell, 1 or 0 when all the ways agree and -1 when they don't, or null
// when no way fits.
function solveLine(known, clue) {
  const n = known.length;
  const k = clue.length;
  const memo = new Int8Array((n + 2) * (k + 1)).fill(-1);
  const place = (i, j) => {
    const end = i + clue[j];
    if (end > n) return false;
    for (let x = i; x < end; x += 1) if (known[x] === 0) return false;
    return end === n || known[end] !== 1;
  };
  const fits = (i, j) => {
    if (i >= n) return j === k;
    const key = i * (k + 1) + j;
    if (memo[key] < 0)
      memo[key] =
        (known[i] !== 1 && fits(i + 1, j)) || (j < k && place(i, j) && fits(i + clue[j] + 1, j + 1))
          ? 1
          : 0;
    return memo[key] === 1;
  };
  if (!fits(0, 0)) return null;
  const fill = new Uint8Array(n);
  const empty = new Uint8Array(n);
  const seen = new Uint8Array((n + 2) * (k + 1));
  const todo = [0];
  seen[0] = 1;
  const visit = (i, j) => {
    const key = i * (k + 1) + j;
    if (i < n && !seen[key]) {
      seen[key] = 1;
      todo.push(key);
    }
  };
  while (todo.length) {
    const key = todo.pop();
    const i = Math.floor(key / (k + 1));
    const j = key % (k + 1);
    if (known[i] !== 1 && fits(i + 1, j)) {
      empty[i] = 1;
      visit(i + 1, j);
    }
    if (j < k && place(i, j) && fits(i + clue[j] + 1, j + 1)) {
      const end = i + clue[j];
      for (let x = i; x < end; x += 1) fill[x] = 1;
      if (end < n) empty[end] = 1;
      visit(end + 1, j + 1);
    }
  }
  return Array.from(fill, (f, i) => (f && !empty[i] ? 1 : empty[i] && !f ? 0 : -1));
}

const cluesOf = (line) => {
  const out = [];
  let run = 0;
  for (const v of line) {
    if (v === 1) run += 1;
    else if (run) {
      out.push(run);
      run = 0;
    }
  }
  if (run) out.push(run);
  return out;
};
const rowOf = (grid, r) => grid.slice(r * N, r * N + N);
const colOf = (grid, c) => Array.from({ length: N }, (_, r) => grid[r * N + c]);

// True when the clues alone settle every square, line by line.
function lineSolvable(rows, cols) {
  const g = new Array(N * N).fill(-1);
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = 0; r < N; r += 1) {
      const res = solveLine(rowOf(g, r), rows[r]);
      if (!res) return false;
      res.forEach((v, c) => {
        if (v >= 0 && g[r * N + c] < 0) {
          g[r * N + c] = v;
          changed = true;
        }
      });
    }
    for (let c = 0; c < N; c += 1) {
      const res = solveLine(colOf(g, c), cols[c]);
      if (!res) return false;
      res.forEach((v, r) => {
        if (v >= 0 && g[r * N + c] < 0) {
          g[r * N + c] = v;
          changed = true;
        }
      });
    }
  }
  return !g.includes(-1);
}

function generate() {
  for (let a = 0; a < 3000; a += 1) {
    const density = 0.56 + Math.min(0.2, a * 0.002);
    const sol = Array.from({ length: N * N }, () => (Math.random() < density ? 1 : 0));
    const rows = [...Array(N).keys()].map((r) => cluesOf(rowOf(sol, r)));
    const cols = [...Array(N).keys()].map((c) => cluesOf(colOf(sol, c)));
    if (lineSolvable(rows, cols)) return sol;
  }
  return new Array(N * N).fill(1);
}

// A saved puzzle is the picture and the marks as strings of digits; anything else starts anew.
function restore(v) {
  const s = typeof v?.s === 'string' && new RegExp(`^[01]{${N * N}}$`).test(v.s) ? v.s : null;
  const m = typeof v?.m === 'string' && new RegExp(`^[012]{${N * N}}$`).test(v.m) ? v.m : null;
  if (!s || !m) return null;
  return { sol: [...s].map(Number), marks: [...m].map(Number) };
}

const savedSolved = Number(await dash.storage.get('solved').catch(() => undefined));
let solvedCount = Number.isInteger(savedSolved) && savedSolved > 0 ? savedSolved : 0;
let game = restore(await dash.storage.get('game').catch(() => undefined)) ?? {
  sol: generate(),
  marks: new Array(N * N).fill(0),
};
let rowClues = [];
let colClues = [];
let mode = 'fill';
let wrong = new Set();
let won = false;
let newArmed = 0;
let focus = 0;
let paint = null; // { from, to } while a stroke is being drawn

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const done = won
      ? dash.storage.remove('game')
      : dash.storage.set('game', { s: game.sol.join(''), m: game.marks.join('') });
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

// ---- the board ----
const board = $('board');
const wrap = $('wrap');
let cells = [];
let rowEls = [];
let colEls = [];

function clueEl(cls, clue, label) {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-label', label);
  for (const n of clue.length ? clue : [0]) {
    const span = document.createElement('span');
    span.textContent = String(n);
    el.append(span);
  }
  return el;
}

function build() {
  rowClues = [...Array(N).keys()].map((r) => cluesOf(rowOf(game.sol, r)));
  colClues = [...Array(N).keys()].map((c) => cluesOf(colOf(game.sol, c)));
  const corner = document.createElement('div');
  corner.className = 'corner';
  colEls = colClues.map((clue, c) =>
    clueEl('clue col', clue, `Column ${c + 1}: ${clue.join(' ') || '0'}`),
  );
  rowEls = rowClues.map((clue, r) =>
    clueEl('clue row', clue, `Row ${r + 1}: ${clue.join(' ') || '0'}`),
  );
  cells = [];
  /** @type {HTMLElement[]} */
  const kids = [corner, ...colEls];
  for (let r = 0; r < N; r += 1) {
    kids.push(rowEls[r]);
    for (let c = 0; c < N; c += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.i = String(r * N + c);
      cells.push(cell);
      kids.push(cell);
    }
  }
  board.replaceChildren(...kids);
  layout();
}

function layout() {
  const longestRow = Math.max(1, ...rowClues.map((c) => c.length));
  const longestCol = Math.max(1, ...colClues.map((c) => c.length));
  const a = longestRow * 0.62 + 0.4;
  const b = longestCol * 0.7 + 0.3;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  const cs = w > 0 && h > 0 ? Math.max(8, Math.floor(Math.min(w / (N + a), h / (N + b)))) : 22;
  board.style.gridTemplateColumns = `${Math.ceil(a * cs)}px repeat(${N}, ${cs}px)`;
  board.style.gridTemplateRows = `${Math.ceil(b * cs)}px repeat(${N}, ${cs}px)`;
  board.style.fontSize = `${Math.max(8, Math.min(15, cs * 0.55)).toFixed(1)}px`;
}

const lineDone = (marks, clue) =>
  cluesOf(marks.map((m) => (m === 1 ? 1 : 0))).join() === clue.join();

function render() {
  cells.forEach((cell, i) => {
    const m = game.marks[i];
    const r = Math.floor(i / N);
    const c = i % N;
    cell.className = 'cell';
    if (m === 1) cell.classList.add('f');
    if (m === 2) cell.classList.add('x');
    if (c % 5 === 4 || c === N - 1) cell.classList.add('b5r');
    if (r % 5 === 4 || r === N - 1) cell.classList.add('b5b');
    if (c === 0) cell.classList.add('bl');
    if (r === 0) cell.classList.add('bt');
    if (wrong.has(i)) cell.classList.add('wrong');
    cell.tabIndex = i === focus ? 0 : -1;
    cell.textContent = m === 2 && !won ? '×' : '';
    cell.setAttribute(
      'aria-label',
      `Row ${r + 1}, column ${c + 1}: ${m === 1 ? 'filled' : m === 2 ? 'crossed' : 'empty'}`,
    );
  });
  rowEls.forEach((el, r) =>
    el.classList.toggle('done', lineDone(rowOf(game.marks, r), rowClues[r])),
  );
  colEls.forEach((el, c) =>
    el.classList.toggle('done', lineDone(colOf(game.marks, c), colClues[c])),
  );
  board.classList.toggle('won', won);
  $('fill').setAttribute('aria-pressed', String(mode === 'fill'));
  $('cross').setAttribute('aria-pressed', String(mode === 'cross'));
  const status = $('status');
  status.classList.toggle('won', won);
  const need = game.sol.filter(Boolean).length;
  const filled = game.marks.filter((m) => m === 1).length;
  if (won)
    status.textContent = `Solved! ${solvedCount === 1 ? 'Your first picture.' : `${solvedCount} pictures so far.`}`;
  else if (wrong.size) status.textContent = `${wrong.size} wrong · ${filled} of ${need} filled`;
  else status.textContent = `${filled} of ${need} filled`;
}

function set(i, to) {
  if (game.marks[i] === to) return;
  game.marks[i] = to;
  wrong.delete(i);
}

function settle() {
  if (game.sol.every((s, i) => (game.marks[i] === 1) === (s === 1))) {
    won = true;
    solvedCount += 1;
    dash.storage.set('solved', solvedCount).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  save();
  render();
}

const cellAt = (target) => /** @type {HTMLElement | null} */ (target?.closest?.('.cell') ?? null);

board.addEventListener('pointerdown', (e) => {
  const cell = cellAt(/** @type {Element} */ (e.target));
  if (!cell || won) return;
  e.preventDefault();
  const i = Number(cell.dataset.i);
  const want = mode === 'cross' || e.button === 2 ? 2 : 1;
  const from = game.marks[i];
  paint = { from, to: from === want ? 0 : want };
  focus = i;
  set(i, paint.to);
  if (cell.hasPointerCapture?.(e.pointerId)) cell.releasePointerCapture(e.pointerId);
  render();
});
board.addEventListener('pointermove', (e) => {
  if (!paint) return;
  const cell = cellAt(document.elementFromPoint?.(e.clientX, e.clientY));
  if (!cell) return;
  const i = Number(cell.dataset.i);
  if (game.marks[i] !== paint.from) return;
  set(i, paint.to);
  render();
});
const endStroke = () => {
  if (!paint) return;
  paint = null;
  settle();
};
document.addEventListener('pointerup', endStroke);
document.addEventListener('pointercancel', endStroke);
board.addEventListener('contextmenu', (e) => e.preventDefault());

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
board.addEventListener('keydown', (e) => {
  const cell = cellAt(/** @type {Element} */ (e.target));
  if (!cell) return;
  const i = Number(cell.dataset.i);
  if (ARROWS[e.key]) {
    e.preventDefault();
    const [dr, dc] = ARROWS[e.key];
    focus = ((Math.floor(i / N) + dr + N) % N) * N + (((i % N) + dc + N) % N);
    render();
    cells[focus].focus();
  } else if (!won && [' ', 'Enter', 'x', 'X'].includes(e.key)) {
    e.preventDefault();
    const want = e.key === 'x' || e.key === 'X' || mode === 'cross' ? 2 : 1;
    focus = i;
    set(i, game.marks[i] === want ? 0 : want);
    settle();
  }
});

function check() {
  if (won) return;
  wrong = new Set();
  game.marks.forEach((m, i) => {
    if ((m === 1 && !game.sol[i]) || (m === 2 && game.sol[i])) wrong.add(i);
  });
  render();
  if (!wrong.size) $('status').textContent = 'No mistakes so far';
}

function newGame() {
  if (game.marks.some(Boolean) && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New again to start over';
    return;
  }
  newArmed = 0;
  game = { sol: generate(), marks: new Array(N * N).fill(0) };
  wrong = new Set();
  won = false;
  focus = 0;
  build();
  save();
  render();
}

$('fill').addEventListener('click', () => {
  mode = 'fill';
  render();
});
$('cross').addEventListener('click', () => {
  mode = 'cross';
  render();
});
$('check').addEventListener('click', check);
$('new').addEventListener('click', newGame);
if (typeof ResizeObserver === 'function') new ResizeObserver(() => layout()).observe(wrap);
dash.onResize(() => layout());
won = false;
build();
render();
