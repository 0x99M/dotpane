// Tic-tac-toe against the computer on a 3 × 3 board. The computer wins when it can, blocks when
// it must, and otherwise prefers the centre and corners. The score is kept in dash.storage.
const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const scoreEl = document.getElementById('score');
const stored = /** @type {any} */ (await dash.storage.get('score').catch(() => undefined));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const score = { w: count(stored?.w), d: count(stored?.d), l: count(stored?.l) };
let first = 'Take turns';
let board = Array(9).fill('');
let over = false;
let thinking = false;
let youStarted = false;
let focus = 4;
let timer;

const cells = Array.from({ length: 9 }, (_, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cell';
  b.setAttribute('role', 'gridcell');
  b.tabIndex = i === focus ? 0 : -1;
  b.addEventListener('click', () => play(i));
  b.addEventListener('focus', () => setFocus(i, false));
  return b;
});
boardEl.replaceChildren(
  ...[0, 1, 2].map((r) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('role', 'row');
    row.append(...cells.slice(r * 3, r * 3 + 3));
    return row;
  }),
);

function winner(b) {
  for (const line of LINES) {
    const [a, c, d] = line;
    if (b[a] && b[a] === b[c] && b[a] === b[d]) return { mark: b[a], line };
  }
  return b.every(Boolean) ? { mark: 'draw', line: [] } : null;
}

// The empty square that completes a line holding two of `mark`, or −1.
function findWin(b, mark) {
  for (const line of LINES) {
    const marks = line.map((i) => b[i]);
    if (marks.filter((m) => m === mark).length === 2 && marks.includes(''))
      return line[marks.indexOf('')];
  }
  return -1;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function computerMove() {
  const win = findWin(board, 'O');
  if (win >= 0) return win;
  const block = findWin(board, 'X');
  if (block >= 0) return block;
  const free = board.map((m, i) => (m ? -1 : i)).filter((i) => i >= 0);
  // A small chance of a plain random move keeps the game beatable.
  if (Math.random() < 0.2) return pick(free);
  if (board[4] === '') return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === '');
  return pick(corners.length ? corners : free);
}

function drawScore() {
  const parts = [
    ['Won', score.w],
    ['Drawn', score.d],
    ['Lost', score.l],
  ];
  scoreEl.replaceChildren(
    ...parts.flatMap(([label, n], i) => {
      const b = document.createElement('b');
      b.textContent = String(n);
      return [`${i ? ' · ' : ''}${label} `, b];
    }),
  );
}

function draw(result) {
  board.forEach((mark, i) => {
    const cell = cells[i];
    cell.textContent = mark === 'X' ? '✕' : mark === 'O' ? '◯' : '';
    cell.className = `cell${mark ? ` ${mark.toLowerCase()}` : ''}`;
    if (result?.line.includes(i)) cell.classList.add('win');
    cell.setAttribute('aria-disabled', String(over || thinking || mark !== ''));
    const what = mark === 'X' ? 'your cross' : mark === 'O' ? "the computer's ring" : 'empty';
    cell.setAttribute('aria-label', `Row ${Math.floor(i / 3) + 1}, column ${(i % 3) + 1}, ${what}`);
  });
  drawScore();
}

function setFocus(i, move) {
  focus = i;
  cells.forEach((c, j) => (c.tabIndex = j === i ? 0 : -1));
  if (move) cells[i].focus();
}

function finish(result) {
  over = true;
  if (result.mark === 'X') score.w += 1;
  else if (result.mark === 'O') score.l += 1;
  else score.d += 1;
  statusEl.textContent =
    result.mark === 'X'
      ? 'You win!'
      : result.mark === 'O'
        ? 'The computer wins.'
        : 'A draw. Nobody wins.';
  dash.storage.set('score', score).catch((err) => dash.log('score not saved:', err.code ?? err));
  draw(result);
}

function computerTurn() {
  thinking = true;
  statusEl.textContent = 'The computer is thinking…';
  draw(null);
  timer = setTimeout(() => {
    board[computerMove()] = 'O';
    thinking = false;
    const result = winner(board);
    if (result) finish(result);
    else {
      statusEl.textContent = 'Your turn.';
      draw(null);
    }
  }, 350);
}

function play(i) {
  if (over || thinking || board[i] !== '') return;
  board[i] = 'X';
  const result = winner(board);
  if (result) finish(result);
  else computerTurn();
}

function newGame() {
  clearTimeout(timer);
  board = Array(9).fill('');
  over = false;
  thinking = false;
  youStarted = first === 'You' ? true : first === 'Computer' ? false : !youStarted;
  if (youStarted) {
    statusEl.textContent = 'Your turn. You are ✕.';
    draw(null);
  } else computerTurn();
}

const MOVES = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
boardEl.addEventListener('keydown', (e) => {
  const step = MOVES[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const next = focus + step;
  const sameRow = Math.abs(step) === 3 || Math.floor(next / 3) === Math.floor(focus / 3);
  if (next >= 0 && next < 9 && sameRow) setFocus(next, true);
});
document.getElementById('new').addEventListener('click', newGame);

function applyProps(props) {
  const value = String(props.first ?? '');
  first = ['You', 'Computer', 'Take turns'].includes(value) ? value : 'Take turns';
  youStarted = false; // so "Take turns" starts with you
  newGame();
}
dash.onProps(applyProps);
applyProps(dash.props);
