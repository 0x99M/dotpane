// Five in a row on a 15×15 board against a computer that scores every free point by the lines of
// five it would build for itself and close for you. The game in progress and your record are kept
// in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const N = 15;
const YOU = 1;
const CPU = 2;
const FIRSTS = ['You', 'Computer', 'Take turns'];
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
// A line of five holding 0 to 5 stones of one side and none of the other is worth this much.
const VALUE = [0, 1, 8, 60, 500, 100000];
const LETTERS = 'ABCDEFGHJKLMNOP';

// Every line of five on the board, and the lines each point belongs to.
const windows = [];
const cellWins = Array.from({ length: N * N }, () => []);
for (let r = 0; r < N; r += 1)
  for (let c = 0; c < N; c += 1)
    for (const [dr, dc] of DIRS) {
      const er = r + dr * 4;
      const ec = c + dc * 4;
      if (er < 0 || er >= N || ec < 0 || ec >= N) continue;
      const id = windows.length;
      const w = [];
      for (let k = 0; k < 5; k += 1) {
        const i = (r + dr * k) * N + c + dc * k;
        w.push(i);
        cellWins[i].push(id);
      }
      windows.push(w);
    }

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
const record = {
  won: count(savedRecord?.won),
  lost: count(savedRecord?.lost),
  draw: count(savedRecord?.draw),
};

const board = new Int8Array(N * N);
const counts = [null, new Int8Array(windows.length), new Int8Array(windows.length)];
let moves = [];
let starter = YOU;
let first = 'Take turns';
let over = false;
let line = [];
let thinking = false;
let focus = (N * N - 1) / 2;
let timer;

const turn = () => (moves.length % 2 === 0 ? starter : 3 - starter);

function place(i, p) {
  board[i] = p;
  for (const w of cellWins[i]) counts[p][w] += 1;
  moves.push(i);
}

function clear() {
  board.fill(0);
  counts[YOU].fill(0);
  counts[CPU].fill(0);
  moves = [];
  over = false;
  line = [];
}

// The run of stones through point i, if it is five or longer.
function winLine(i) {
  const p = board[i];
  const r = Math.floor(i / N);
  const c = i % N;
  for (const [dr, dc] of DIRS) {
    const run = [i];
    for (const s of [1, -1]) {
      let rr = r + dr * s;
      let cc = c + dc * s;
      while (rr >= 0 && rr < N && cc >= 0 && cc < N && board[rr * N + cc] === p) {
        run.push(rr * N + cc);
        rr += dr * s;
        cc += dc * s;
      }
    }
    if (run.length >= 5) return run;
  }
  return null;
}

function near(i) {
  const r = Math.floor(i / N);
  const c = i % N;
  for (let rr = Math.max(0, r - 2); rr <= Math.min(N - 1, r + 2); rr += 1)
    for (let cc = Math.max(0, c - 2); cc <= Math.min(N - 1, c + 2); cc += 1)
      if (board[rr * N + cc]) return true;
  return false;
}

// What a stone of `me` on point i builds, plus what it takes away from the other side.
function pointScore(i, me) {
  const op = 3 - me;
  let attack = 0;
  let defence = 0;
  for (const w of cellWins[i]) {
    const a = counts[me][w];
    const b = counts[op][w];
    if (b === 0) attack += VALUE[a + 1] - VALUE[a];
    if (a === 0) defence += VALUE[b + 1] - VALUE[b];
  }
  return attack * 1.15 + defence;
}

function choose(me) {
  if (!moves.length) return (N * N - 1) / 2;
  let best = -1;
  let top = -Infinity;
  for (let i = 0; i < N * N; i += 1) {
    if (board[i] || !near(i)) continue;
    const s = pointScore(i, me) + Math.random() * 2;
    if (s > top) {
      top = s;
      best = i;
    }
  }
  return best;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const game = over || !moves.length ? null : { m: moves, s: starter };
    (game ? dash.storage.set('game', game) : dash.storage.remove('game')).catch(failed);
    dash.storage.set('record', record).catch(failed);
  }, 800);
}

function afterMove(i) {
  const run = winLine(i);
  if (run) {
    over = true;
    line = run;
    record[board[i] === YOU ? 'won' : 'lost'] += 1;
  } else if (moves.length === N * N) {
    over = true;
    record.draw += 1;
  }
  save();
}

function cpuTurn() {
  thinking = true;
  render();
  timer = setTimeout(() => {
    const i = choose(CPU);
    thinking = false;
    if (i >= 0) {
      place(i, CPU);
      afterMove(i);
    }
    render();
  }, 250);
}

function play(i) {
  if (over || thinking || turn() !== YOU || board[i]) return;
  place(i, YOU);
  afterMove(i);
  render();
  if (!over) cpuTurn();
}

const name = (i) => `${LETTERS[i % N]}${N - Math.floor(i / N)}`;
const points = [];
for (let i = 0; i < N * N; i += 1) {
  const pt = document.createElement('button');
  pt.type = 'button';
  pt.className = 'pt';
  pt.addEventListener('click', () => {
    focus = i;
    play(i);
  });
  points.push(pt);
}
$('points').replaceChildren(...points);

function render() {
  const last = moves.length ? moves[moves.length - 1] : -1;
  const wins = new Set(line);
  const locked = over || thinking || turn() !== YOU;
  points.forEach((pt, i) => {
    const v = board[i];
    pt.className = `pt${v ? ` p${v}` : ''}${i === last ? ' last' : ''}${wins.has(i) ? ' win' : ''}`;
    pt.tabIndex = i === focus ? 0 : -1;
    pt.setAttribute('aria-disabled', String(locked || v !== 0));
    const who = v === YOU ? 'your stone' : v === CPU ? "computer's stone" : 'empty';
    pt.setAttribute('aria-label', `${name(i)}, ${who}${i === last ? ', last move' : ''}`);
  });
  let text = moves.length ? 'Your move' : 'Your move: anywhere you like';
  if (over && line.length)
    text = board[line[0]] === YOU ? 'Five in a row. You win!' : 'The computer wins';
  else if (over) text = 'A draw: the board is full';
  else if (thinking) text = 'The computer is thinking…';
  else if (last >= 0) text = `Computer played ${name(last)}. Your move`;
  $('status').textContent = text;
  $('s-won').textContent = String(record.won);
  $('s-lost').textContent = String(record.lost);
  $('s-draw').textContent = String(record.draw);
}

function newGame() {
  clearTimeout(timer);
  thinking = false;
  const previous = starter;
  clear();
  if (first === 'You') starter = YOU;
  else if (first === 'Computer') starter = CPU;
  else starter = previous === YOU ? CPU : YOU;
  focus = (N * N - 1) / 2;
  save();
  render();
  if (starter === CPU) cpuTurn();
}

// A saved game is the list of points played and who started; anything odd starts afresh.
function restore(saved) {
  const m = saved?.m;
  if (!Array.isArray(m) || (saved.s !== YOU && saved.s !== CPU)) return false;
  starter = saved.s;
  for (const i of m) {
    if (!Number.isInteger(i) || i < 0 || i >= N * N || board[i] || over) {
      clear();
      return false;
    }
    place(i, turn());
    if (winLine(i)) over = true;
  }
  if (over) clear();
  return moves.length > 0;
}

$('new').addEventListener('click', newGame);
$('points').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[
    e.key
  ];
  if (!step) return;
  e.preventDefault();
  const r = Math.min(N - 1, Math.max(0, Math.floor(focus / N) + step[0]));
  const c = Math.min(N - 1, Math.max(0, (focus % N) + step[1]));
  focus = r * N + c;
  points.forEach((pt, i) => (pt.tabIndex = i === focus ? 0 : -1));
  points[focus].focus();
});

const resumed = restore(await dash.storage.get('game').catch(() => undefined));
first = FIRSTS.includes(String(dash.props.first)) ? String(dash.props.first) : 'Take turns';
if (!resumed) {
  starter = CPU; // so that taking turns starts with you
  newGame();
} else {
  render();
  if (turn() === CPU) cpuTurn();
}

dash.onProps((props) => {
  first = FIRSTS.includes(String(props.first)) ? String(props.first) : 'Take turns';
});
