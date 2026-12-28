// A 9×9 number puzzle made in the pane: a solved grid from randomised backtracking, then numbers
// removed while the puzzle keeps exactly one solution. The game in progress lives in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const CLUES = 32;
const R = [];
const C = [];
const B = [];
for (let i = 0; i < 81; i += 1) {
  R.push(Math.floor(i / 9));
  C.push(i % 9);
  B.push(Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3));
}

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function bitCount(m) {
  let n = 0;
  for (let x = m; x; x &= x - 1) n += 1;
  return n;
}

// Counts solutions of a grid (0 = empty), stopping at `limit`, and keeps the first one found.
function solve(grid, limit, random) {
  const g = grid.slice();
  const rows = new Array(9).fill(0);
  const cols = new Array(9).fill(0);
  const boxes = new Array(9).fill(0);
  for (let i = 0; i < 81; i += 1) {
    if (!g[i]) continue;
    const b = 1 << g[i];
    if ((rows[R[i]] | cols[C[i]] | boxes[B[i]]) & b) return { count: 0, first: null };
    rows[R[i]] |= b;
    cols[C[i]] |= b;
    boxes[B[i]] |= b;
  }
  let count = 0;
  let first = null;
  const step = () => {
    let best = -1;
    let mask = 0;
    let fewest = 10;
    for (let i = 0; i < 81; i += 1) {
      if (g[i]) continue;
      const m = 0x3fe & ~(rows[R[i]] | cols[C[i]] | boxes[B[i]]);
      const n = bitCount(m);
      if (n < fewest) {
        best = i;
        mask = m;
        fewest = n;
        if (n === 0) return;
      }
    }
    if (best < 0) {
      count += 1;
      if (first === null) first = g.slice();
      return;
    }
    let digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => mask & (1 << d));
    if (random) digits = shuffled(digits);
    for (const d of digits) {
      const b = 1 << d;
      g[best] = d;
      rows[R[best]] |= b;
      cols[C[best]] |= b;
      boxes[B[best]] |= b;
      step();
      g[best] = 0;
      rows[R[best]] &= ~b;
      cols[C[best]] &= ~b;
      boxes[B[best]] &= ~b;
      if (count >= limit) return;
    }
  };
  step();
  return { count, first };
}

function generate(target) {
  const solution = solve(new Array(81).fill(0), 1, true).first;
  const puzzle = solution.slice();
  let clues = 81;
  for (const i of shuffled([...Array(81).keys()])) {
    if (clues <= target) break;
    const keep = puzzle[i];
    puzzle[i] = 0;
    if (solve(puzzle, 2, false).count === 1) clues -= 1;
    else puzzle[i] = keep;
  }
  return { puzzle, solution, entries: new Array(81).fill(0) };
}

// A saved game is three strings of 81 digits; anything else starts a new puzzle.
function restore(v) {
  const digits = (s) => (typeof s === 'string' && /^\d{81}$/.test(s) ? [...s].map(Number) : null);
  const puzzle = digits(v?.p);
  const solution = digits(v?.s);
  const entries = digits(v?.e);
  if (!puzzle || !solution || !entries || solution.includes(0)) return null;
  if (puzzle.some((d, i) => d !== 0 && d !== solution[i])) return null;
  if (solve(solution, 1, false).count !== 1) return null;
  return { puzzle, solution, entries: entries.map((d, i) => (puzzle[i] ? 0 : d)) };
}

const savedSolved = Number(await dash.storage.get('solved').catch(() => undefined));
let solvedCount = Number.isInteger(savedSolved) && savedSolved > 0 ? savedSolved : 0;
let game = restore(await dash.storage.get('game').catch(() => undefined)) ?? generate(CLUES);
let sel = -1;
let wrong = new Set();
let checked = false;
let won = false;
let highlight = true;
let newArmed = 0;

const value = (i) => game.puzzle[i] || game.entries[i];

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = won
      ? null
      : { p: game.puzzle.join(''), s: game.solution.join(''), e: game.entries.join('') };
    const done = data === null ? dash.storage.remove('game') : dash.storage.set('game', data);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const cells = [];
for (let i = 0; i < 81; i += 1) {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.addEventListener('click', () => select(i));
  cell.addEventListener('focus', () => {
    if (sel !== i) select(i);
  });
  cells.push(cell);
}
$('board').replaceChildren(...cells);

function render() {
  const sv = sel >= 0 ? value(sel) : 0;
  const focusable = sel >= 0 ? sel : 0;
  cells.forEach((cell, i) => {
    const v = value(i);
    const given = game.puzzle[i] !== 0;
    const peer =
      highlight && sel >= 0 && i !== sel && (R[i] === R[sel] || C[i] === C[sel] || B[i] === B[sel]);
    cell.textContent = v ? String(v) : '';
    cell.className = 'cell';
    if (given) cell.classList.add('given');
    if (C[i] === 2 || C[i] === 5) cell.classList.add('c3');
    if (R[i] === 2 || R[i] === 5) cell.classList.add('r3');
    if (peer) cell.classList.add('peer');
    if (sv && v === sv && i !== sel) cell.classList.add('same');
    if (i === sel) cell.classList.add('sel');
    if (wrong.has(i)) cell.classList.add('wrong');
    cell.tabIndex = i === focusable ? 0 : -1;
    cell.setAttribute(
      'aria-label',
      `Row ${R[i] + 1}, column ${C[i] + 1}: ${v ? v : 'empty'}${given ? ', given' : ''}${wrong.has(i) ? ', wrong' : ''}`,
    );
  });
  $('board').classList.toggle('won', won);
  const left = game.entries.filter((d, i) => !d && !game.puzzle[i]).length;
  const status = $('status');
  status.classList.toggle('won', won);
  if (won)
    status.textContent = `Solved! ${solvedCount === 1 ? 'Your first one.' : `${solvedCount} solved so far.`}`;
  else if (checked)
    status.textContent =
      wrong.size === 0 ? `No mistakes yet, ${left} to go` : `${wrong.size} wrong, ${left} to go`;
  else status.textContent = `${left} squares to go`;
}

function select(i) {
  sel = i;
  render();
}

function move(dr, dc) {
  const base = sel >= 0 ? sel : 0;
  const r = (R[base] + dr + 9) % 9;
  const c = (C[base] + dc + 9) % 9;
  select(r * 9 + c);
  cells[sel].focus();
}

function setDigit(d) {
  if (won || sel < 0 || game.puzzle[sel]) return;
  game.entries[sel] = d;
  wrong.delete(sel);
  if (game.solution.every((s, i) => value(i) === s)) {
    won = true;
    solvedCount += 1;
    dash.storage.set('solved', solvedCount).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  save();
  render();
}

function check() {
  if (won) return;
  wrong = new Set();
  game.entries.forEach((d, i) => {
    if (d && d !== game.solution[i]) wrong.add(i);
  });
  checked = true;
  render();
}

function newGame() {
  const started = game.entries.some(Boolean);
  if (started && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New again to start over';
    return;
  }
  newArmed = 0;
  game = generate(CLUES);
  sel = -1;
  wrong = new Set();
  checked = false;
  won = false;
  save();
  render();
}

$('pad').replaceChildren(
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = d ? String(d) : '×';
    button.setAttribute('aria-label', d ? `Enter ${d}` : 'Clear square');
    button.addEventListener('click', () => setDigit(d));
    return button;
  }),
);
$('check').addEventListener('click', check);
$('new').addEventListener('click', newGame);

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
document.addEventListener('keydown', (e) => {
  const onCell = /** @type {Element} */ (e.target).classList?.contains('cell');
  if (onCell && ARROWS[e.key]) {
    e.preventDefault();
    const [dr, dc] = ARROWS[e.key];
    move(dr, dc);
  } else if (/^[1-9]$/.test(e.key)) {
    e.preventDefault();
    setDigit(Number(e.key));
  } else if (['Backspace', 'Delete', '0', '.'].includes(e.key) && sel >= 0) {
    e.preventDefault();
    setDigit(0);
  }
});

function applyProps(props) {
  highlight = props.highlight !== false;
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
