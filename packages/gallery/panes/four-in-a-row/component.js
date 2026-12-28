// Four in a row against the computer on a 7 by 6 board. Drop a disc with a click, a column number
// or the arrow keys and Enter. Wins, losses and draws are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const COLS = 7;
const ROWS = 6;
const YOU = 1;
const CPU = 2;
const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const stored = /** @type {any} */ (await dash.storage.get('score').catch(() => undefined));
const score = { you: count(stored?.you), cpu: count(stored?.cpu), draws: count(stored?.draws) };

/** @type {number[][]} board[column][row], row 0 at the bottom; 0 empty, 1 you, 2 computer. */
let board = [];
let turn = YOU;
let starter = YOU;
let over = false;
let thinking = false;
let last = null; // [column, row] of the newest disc
let line = []; // the winning four (or more)
let focusCol = 3;
let timer;

const columns = Array.from({ length: COLS }, (_, c) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'col';
  button.tabIndex = c === focusCol ? 0 : -1;
  for (let r = ROWS - 1; r >= 0; r -= 1) {
    const hole = document.createElement('span');
    hole.className = 'hole';
    button.append(hole);
  }
  button.addEventListener('click', () => {
    focusCol = c;
    play(c);
  });
  button.addEventListener('focus', () => {
    focusCol = c;
    roving();
  });
  return button;
});
$('board').replaceChildren(...columns);

const height = (b, c) => b[c].indexOf(0); // the free row, or −1 when the column is full
const open = (b) => [...Array(COLS).keys()].filter((c) => height(b, c) >= 0);

// The cells of a line of four or more through (c, r), or null.
function lineAt(b, c, r) {
  const p = b[c][r];
  for (const [dc, dr] of DIRS) {
    const cells = [[c, r]];
    for (const s of [1, -1]) {
      let x = c + dc * s;
      let y = r + dr * s;
      while (x >= 0 && x < COLS && y >= 0 && y < ROWS && b[x][y] === p) {
        cells.push([x, y]);
        x += dc * s;
        y += dr * s;
      }
    }
    if (cells.length >= 4) return cells;
  }
  return null;
}

// How many lines of four through (c, r) are still open to player p, weighted by p's discs in them.
function promise(b, c, r, p) {
  let total = 0;
  for (const [dc, dr] of DIRS)
    for (let k = -3; k <= 0; k += 1) {
      let mine = 0;
      let ok = true;
      for (let i = 0; i < 4 && ok; i += 1) {
        const x = c + dc * (k + i);
        const y = r + dr * (k + i);
        if (x < 0 || x >= COLS || y < 0 || y >= ROWS || b[x][y] === 3 - p) ok = false;
        else if (b[x][y] === p) mine += 1;
      }
      if (ok) total += 1 + mine * mine;
    }
  return total;
}

// Win if it can, block if it must, never hand over a win when it has a choice, then the
// most promising hole, leaning to the middle, with a little chance so games differ.
function choose() {
  const moves = open(board);
  for (const p of [CPU, YOU])
    for (const c of moves) {
      const r = height(board, c);
      board[c][r] = p;
      const wins = lineAt(board, c, r) !== null;
      board[c][r] = 0;
      if (wins) return c;
    }
  let best = moves[0];
  let bestScore = -Infinity;
  for (const c of moves) {
    const r = height(board, c);
    board[c][r] = CPU;
    let s = 3 - Math.abs(c - 3) + promise(board, c, r, CPU) * 0.4 + Math.random() * 2;
    if (r + 1 < ROWS) {
      board[c][r + 1] = YOU;
      if (lineAt(board, c, r + 1)) s -= 100;
      board[c][r + 1] = 0;
    }
    board[c][r] = 0;
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

function drop(c, p) {
  const r = height(board, c);
  board[c][r] = p;
  last = [c, r];
  const four = lineAt(board, c, r);
  if (four) {
    line = four;
    finish(p === YOU ? 'you' : 'cpu');
  } else if (open(board).length === 0) finish('draws');
  else turn = 3 - p;
  draw();
}

function play(c) {
  if (over || thinking || turn !== YOU || height(board, c) < 0) return;
  drop(c, YOU);
  if (!over) cpuTurn();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    thinking = false;
    drop(choose(), CPU);
  }, 350);
}

function finish(who) {
  over = true;
  score[who] += 1;
  dash.storage.set('score', score).catch((err) => dash.log('not saved:', err.code ?? err));
}

function roving() {
  columns.forEach((b, i) => (b.tabIndex = i === focusCol ? 0 : -1));
}

function draw() {
  columns.forEach((button, c) => {
    const holes = [...button.children].reverse();
    holes.forEach((hole, r) => {
      const v = board[c][r];
      hole.className = `hole${v ? ` p${v}` : ''}`;
      if (last && last[0] === c && last[1] === r) hole.classList.add('fresh');
      if (line.some(([x, y]) => x === c && y === r)) hole.classList.add('win');
    });
    const free = ROWS - board[c].filter(Boolean).length;
    const blocked = over || thinking || turn !== YOU || free === 0;
    button.setAttribute('aria-disabled', String(blocked));
    button.setAttribute('aria-label', `Column ${c + 1}, ${free === 0 ? 'full' : `${free} free`}`);
  });
  let text = 'Your move';
  if (over && line.length) text = turn === YOU ? 'Four in a row. You win!' : 'The computer wins';
  else if (over) text = 'A draw: the board is full';
  else if (thinking) text = 'The computer is thinking…';
  $('status').textContent = text;
  $('s-you').textContent = String(score.you);
  $('s-cpu').textContent = String(score.cpu);
  $('s-draw').textContent = String(score.draws);
}

function newGame(first) {
  clearTimeout(timer);
  board = Array.from({ length: COLS }, () => new Array(ROWS).fill(0));
  starter = first;
  turn = first;
  over = false;
  thinking = false;
  last = null;
  line = [];
  draw();
  if (first === CPU) cpuTurn();
}

$('new').addEventListener('click', () => newGame(3 - starter));
$('board').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, Home: -focusCol, End: COLS - 1 - focusCol }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  focusCol = Math.min(COLS - 1, Math.max(0, focusCol + step));
  roving();
  columns[focusCol].focus();
});
document.addEventListener('keydown', (e) => {
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= COLS && !e.ctrlKey && !e.metaKey && !e.altKey) {
    focusCol = n - 1;
    roving();
    play(n - 1);
  }
});
dash.onProps((props) => newGame(props.first === 'Computer' ? CPU : YOU));
newGame(dash.props.first === 'Computer' ? CPU : YOU);
