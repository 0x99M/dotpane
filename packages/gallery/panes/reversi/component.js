// Reversi on an 8×8 board against the computer, which weighs squares (corners high, the squares
// beside an open corner low) and checks your best reply. Passes are automatic; the game in
// progress and your record are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const N = 8;
const YOU = 1; // lime, moves first
const CPU = 2;
const DIRS = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];
// Classic square weights; the squares beside a corner lose their penalty once it is taken.
const W = [
  100, -20, 10, 5, 5, 10, -20, 100, -20, -50, -2, -2, -2, -2, -50, -20, 10, -2, 1, 1, 1, 1, -2, 10,
  5, -2, 1, 0, 0, 1, -2, 5, 5, -2, 1, 0, 0, 1, -2, 5, 10, -2, 1, 1, 1, 1, -2, 10, -20, -50, -2, -2,
  -2, -2, -50, -20, 100, -20, 10, 5, 5, 10, -20, 100,
];
const CORNER_OF = new Map();
const NEAR = { 0: [1, 8, 9], 7: [6, 15, 14], 56: [57, 48, 49], 63: [62, 55, 54] };
for (const [corner, near] of Object.entries(NEAR))
  for (const s of near) CORNER_OF.set(s, Number(corner));

function startBoard() {
  const b = new Int8Array(N * N);
  b[27] = CPU;
  b[36] = CPU;
  b[28] = YOU;
  b[35] = YOU;
  return b;
}

function flipsFor(b, s, p) {
  if (b[s]) return [];
  const r = Math.floor(s / N);
  const c = s % N;
  const out = [];
  for (const [dr, dc] of DIRS) {
    const run = [];
    let rr = r + dr;
    let cc = c + dc;
    while (rr >= 0 && rr < N && cc >= 0 && cc < N && b[rr * N + cc] === 3 - p) {
      run.push(rr * N + cc);
      rr += dr;
      cc += dc;
    }
    if (run.length && rr >= 0 && rr < N && cc >= 0 && cc < N && b[rr * N + cc] === p)
      out.push(...run);
  }
  return out;
}

function movesFor(b, p) {
  const list = [];
  for (let s = 0; s < N * N; s += 1) {
    const flips = flipsFor(b, s, p);
    if (flips.length) list.push({ s, flips });
  }
  return list;
}

function apply(b, m, p) {
  const n = b.slice();
  n[m.s] = p;
  for (const f of m.flips) n[f] = p;
  return n;
}

function weight(b, s) {
  const corner = CORNER_OF.get(s);
  return corner !== undefined && b[corner] ? 4 : W[s];
}

// The position from the computer's side: square weights and how many moves each side has.
function evaluate(b) {
  const mine = movesFor(b, CPU).length;
  const theirs = movesFor(b, YOU).length;
  if (!mine && !theirs) {
    let d = 0;
    for (const v of b) d += v === CPU ? 1 : v === YOU ? -1 : 0;
    return d * 1000;
  }
  let s = 0;
  for (let i = 0; i < N * N; i += 1) if (b[i]) s += b[i] === CPU ? weight(b, i) : -weight(b, i);
  return s + 4 * (mine - theirs);
}

// Two plies: each computer move is scored by your best answer to it.
function pickMove(b) {
  let best = -Infinity;
  let good = [];
  for (const m of movesFor(b, CPU)) {
    const after = apply(b, m, CPU);
    const replies = movesFor(after, YOU);
    let v = replies.length ? Infinity : evaluate(after) + 30;
    for (const r of replies) v = Math.min(v, evaluate(apply(after, r, YOU)));
    if (v > best) {
      best = v;
      good = [m];
    } else if (v === best) good.push(m);
  }
  return good[Math.floor(Math.random() * good.length)];
}

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
const record = {
  won: count(savedRecord?.won),
  lost: count(savedRecord?.lost),
  draw: count(savedRecord?.draw),
};

let board = startBoard();
let turn = YOU;
let history = [];
let legal = [];
let over = false;
let passed = 0; // the side that just had to pass, if any
let thinking = false;
let showMoves = true;
let last = -1;
let fresh = [];
let focus = 19;
let newArmed = 0;
let timer;

const discs = (p) => board.reduce((n, v) => n + (v === p ? 1 : 0), 0);

function play(s) {
  const m = legal.find((x) => x.s === s);
  if (!m) return false;
  board = apply(board, m, turn);
  history.push(s);
  last = s;
  fresh = m.flips;
  passed = 0;
  const next = 3 - turn;
  if (movesFor(board, next).length) turn = next;
  else if (movesFor(board, turn).length) passed = next;
  else over = true;
  legal = over ? [] : movesFor(board, turn);
  return true;
}

function replay(list) {
  board = startBoard();
  turn = YOU;
  history = [];
  over = false;
  passed = 0;
  last = -1;
  fresh = [];
  legal = movesFor(board, turn);
  for (const s of Array.isArray(list) ? list : []) if (over || !play(s)) break;
  fresh = [];
  if (over) replay([]);
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const done =
      over || !history.length
        ? dash.storage.remove('game')
        : dash.storage.set('game', { moves: history });
    done.catch(failed);
    dash.storage.set('record', record).catch(failed);
  }, 800);
}

function after() {
  if (over) {
    const d = discs(YOU) - discs(CPU);
    record[d > 0 ? 'won' : d < 0 ? 'lost' : 'draw'] += 1;
  }
  save();
  draw();
  if (!over && turn === CPU) cpuTurn();
}

const squares = Array.from({ length: N * N }, (_, s) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sq';
  button.addEventListener('click', () => {
    focus = s;
    if (over || thinking || turn !== YOU) return;
    if (play(s)) after();
  });
  button.addEventListener('focus', () => {
    focus = s;
  });
  return button;
});
$('board').replaceChildren(...squares);

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(
    () => {
      thinking = false;
      play(pickMove(board).s);
      after();
    },
    passed === YOU ? 700 : 400,
  );
}

const coord = (s) => `${'abcdefgh'[s % N]}${Math.floor(s / N) + 1}`;

function draw() {
  const can = new Set(turn === YOU && !thinking && !over ? legal.map((m) => m.s) : []);
  squares.forEach((sq, s) => {
    const v = board[s];
    sq.className = 'sq';
    if (showMoves && can.has(s)) sq.classList.add('can');
    sq.tabIndex = s === focus ? 0 : -1;
    sq.setAttribute('aria-disabled', String(!can.has(s)));
    const kids = [];
    if (v) {
      const disc = document.createElement('span');
      disc.className = `disc p${v}`;
      if (s === last) disc.classList.add('last');
      if (fresh.includes(s)) disc.classList.add('flip');
      kids.push(disc);
    }
    sq.replaceChildren(...kids);
    const what = v === YOU ? 'yours' : v === CPU ? "the computer's" : 'empty';
    sq.setAttribute('aria-label', `${coord(s)}: ${what}${can.has(s) ? ', you can play here' : ''}`);
  });
  const you = discs(YOU);
  const cpu = discs(CPU);
  let text = 'Your move';
  if (over && you > cpu) text = `You win, ${you} to ${cpu}!`;
  else if (over && you < cpu) text = `The computer wins, ${cpu} to ${you}`;
  else if (over) text = `A draw, ${you} each`;
  else if (passed === YOU) text = 'You have no move, so the computer plays again';
  else if (thinking) text = 'The computer is thinking…';
  else if (passed === CPU) text = 'The computer has no move and passes. Your move';
  $('status').textContent = text;
  $('d-you').textContent = String(you);
  $('d-cpu').textContent = String(cpu);
  $('record').textContent = `${record.won} won · ${record.lost} lost · ${record.draw} drawn`;
}

function newGame() {
  if (history.length && !over && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New game again to start over';
    return;
  }
  newArmed = 0;
  clearTimeout(timer);
  thinking = false;
  replay([]);
  save();
  draw();
}

$('new').addEventListener('click', newGame);
$('board').addEventListener('keydown', (e) => {
  const d = { ArrowUp: -N, ArrowDown: N, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const next = focus + d;
  if (
    next < 0 ||
    next >= N * N ||
    (Math.abs(d) === 1 && Math.floor(next / N) !== Math.floor(focus / N))
  )
    return;
  focus = next;
  draw();
  squares[focus].focus();
});

replay(/** @type {any} */ (await dash.storage.get('game').catch(() => undefined))?.moves);

function applyProps(props) {
  showMoves = props.showMoves !== false;
  draw();
}
dash.onProps(applyProps);
applyProps(dash.props);
if (!over && turn === CPU) cpuTurn();
