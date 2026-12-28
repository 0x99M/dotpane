// Gomoku against a computer with four levels: point scoring on Easy and Medium, an alpha-beta search
// over the best-scored points on Hard and Expert (deepened until a 125 ms budget runs out). 15×15 or
// 19×19, free or exactly-five rule, undo, hints, move numbers, and a record per level in storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 1;
const CPU = 2;
const WIN = 10000000;
const BUDGET_MS = 125;
const LEVELS = {
  Easy: { depth: 0, width: 4, defence: 0.5, miss: 0.35 },
  Medium: { depth: 0, width: 1, defence: 1, miss: 0 },
  Hard: { depth: 3, width: 8, defence: 1, miss: 0 },
  Expert: { depth: 9, width: 9, defence: 1, miss: 0 },
};
const SIZES = ['15×15', '19×19'];
const RULES = ['Five or more', 'Exactly five'];
const FIRSTS = ['You', 'Computer', 'Take turns'];
const RESULTS = ['won', 'lost', 'draw'];
const LETTERS = 'ABCDEFGHJKLMNOPQRST';
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
const STOP = new Error('out of time');

// The record and the recent games, checked field by field: storage is only what was written.
const emptyRecord = () =>
  Object.fromEntries(Object.keys(LEVELS).map((l) => [l, { won: 0, lost: 0, draw: 0 }]));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of Object.keys(LEVELS))
  for (const k of RESULTS) record[l][k] = count(savedRecord?.[l]?.[k]);
const savedGames = await dash.storage.get('games').catch(() => undefined);
let games = (Array.isArray(savedGames) ? savedGames : [])
  .filter(
    (g) =>
      Number.isFinite(g?.at) &&
      g.level in LEVELS &&
      SIZES.includes(g.size) &&
      RULES.includes(g.rule) &&
      RESULTS.includes(g.result) &&
      Number.isInteger(g.moves),
  )
  .slice(0, 30);

// The engine: every line of five, how many stones each side has in it, and a running score.
let N = 15;
let NN = N * N;
let exact = false;
let V = [0, 1, 8, 60, 500, 100000];
let cellWins = [];
let around = [];
let counts = [null, new Int8Array(0), new Int8Array(0)];
let score = [0, 0, 0];
let board = new Int8Array(0);
let nearby = new Int16Array(0);

function setup(size, rule) {
  N = Number(size.split('×')[0]);
  NN = N * N;
  exact = rule === 'Exactly five';
  // With exactly five, a full line of five may be an overline, so wins are only ever found by
  // looking at the actual run of stones.
  V = [0, 1, 8, 60, 500, exact ? 0 : 100000];
  cellWins = Array.from({ length: NN }, () => []);
  let id = 0;
  for (let r = 0; r < N; r += 1)
    for (let c = 0; c < N; c += 1)
      for (const [dr, dc] of DIRS) {
        const er = r + dr * 4;
        const ec = c + dc * 4;
        if (er < 0 || er >= N || ec < 0 || ec >= N) continue;
        for (let k = 0; k < 5; k += 1) cellWins[(r + dr * k) * N + c + dc * k].push(id);
        id += 1;
      }
  around = Array.from({ length: NN }, (_, i) => {
    const r = Math.floor(i / N);
    const c = i % N;
    const list = [];
    for (let rr = Math.max(0, r - 2); rr <= Math.min(N - 1, r + 2); rr += 1)
      for (let cc = Math.max(0, c - 2); cc <= Math.min(N - 1, c + 2); cc += 1)
        list.push(rr * N + cc);
    return list;
  });
  counts = [null, new Int8Array(id), new Int8Array(id)];
  score = [0, 0, 0];
  board = new Int8Array(NN);
  nearby = new Int16Array(NN);
}

function put(i, p) {
  const op = 3 - p;
  for (const w of cellWins[i]) {
    const a = counts[p][w];
    const b = counts[op][w];
    if (b === 0) score[p] += V[a + 1] - V[a];
    else if (a === 0) score[op] -= V[b];
    counts[p][w] = a + 1;
  }
  board[i] = p;
  for (const j of around[i]) nearby[j] += 1;
}

function lift(i, p) {
  const op = 3 - p;
  for (const w of cellWins[i]) {
    const a = counts[p][w] - 1;
    const b = counts[op][w];
    counts[p][w] = a;
    if (b === 0) score[p] -= V[a + 1] - V[a];
    else if (a === 0) score[op] += V[b];
  }
  board[i] = 0;
  for (const j of around[i]) nearby[j] -= 1;
}

// The winning run through point i if a stone of p stood there, else null.
function runAt(i, p) {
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
    if (exact ? run.length === 5 : run.length >= 5) return run;
  }
  return null;
}

// Scores the free points next to stones for side p; returns a winning point at once if p has one.
function scan(p, width, defence = 1) {
  const op = 3 - p;
  const list = [];
  for (let i = 0; i < NN; i += 1) {
    if (board[i] || !nearby[i]) continue;
    let attack = 0;
    let block = 0;
    let four = false;
    for (const w of cellWins[i]) {
      const a = counts[p][w];
      const b = counts[op][w];
      if (b === 0) {
        attack += V[a + 1] - V[a];
        if (a === 4) four = true;
      }
      if (a === 0) block += V[b + 1] - V[b];
    }
    if (four && runAt(i, p)) return { win: i, list: [i] };
    list.push([attack * 1.15 + block * defence, i]);
  }
  list.sort((x, y) => y[0] - x[0]);
  return { win: -1, list: list.slice(0, width).map((x) => x[1]) };
}

let deadline = 0;
let nodes = 0;
function negamax(p, depth, alpha, beta, width) {
  nodes += 1;
  if ((nodes & 127) === 0 && performance.now() > deadline) throw STOP;
  const { win, list } = scan(p, width);
  if (win >= 0) return WIN + depth;
  if (depth === 0 || !list.length) return score[p] * 1.25 - score[3 - p];
  let best = -Infinity;
  for (const i of list) {
    put(i, p);
    let v;
    try {
      v = -negamax(3 - p, depth - 1, -beta, -alpha, width);
    } finally {
      lift(i, p);
    }
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

// Picks a point for side `me`, and says how far it looked.
function think(me, level) {
  const cfg = LEVELS[level];
  if (!board.some(Boolean)) return { move: (NN - 1) / 2, depth: 0 };
  const own = scan(me, 1);
  if (own.win >= 0) return { move: own.win, depth: 1 };
  const threat = scan(3 - me, 1).win;
  if (threat >= 0 && Math.random() >= cfg.miss) return { move: threat, depth: 1 };
  const first = scan(me, Math.max(cfg.width, 1), cfg.defence).list;
  if (!cfg.depth) {
    const pick = first[Math.floor(Math.random() * Math.min(first.length, cfg.width))];
    return { move: pick ?? first[0] ?? -1, depth: 0 };
  }
  deadline = performance.now() + BUDGET_MS;
  nodes = 0;
  let move = first[0] ?? -1;
  let reached = 0;
  let order = first;
  for (let depth = 1; depth <= cfg.depth; depth += 2) {
    try {
      let best = -Infinity;
      let bestMove = order[0];
      const scores = new Map();
      for (const i of order) {
        put(i, me);
        let v;
        try {
          v = -negamax(3 - me, depth - 1, -Infinity, -best, cfg.width);
        } finally {
          lift(i, me);
        }
        scores.set(i, v);
        if (v > best) {
          best = v;
          bestMove = i;
        }
      }
      move = bestMove;
      reached = depth;
      if (best >= WIN) break;
      order = [...order].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
    } catch (err) {
      if (err !== STOP) throw err;
      break;
    }
  }
  return { move, depth: reached };
}

// Game state, on top of the engine.
let moves = [];
let starter = YOU;
let lastStarter = CPU;
let over = false;
let line = [];
let thinking = false;
let help = false;
let hint = -1;
let focus = 0;
let timer;
let points = [];
let level = 'Medium';
let size = '15×15';
let rule = 'Five or more';

const turn = () => (moves.length % 2 === 0 ? starter : 3 - starter);
const name = (i) => `${LETTERS[i % N]}${N - Math.floor(i / N)}`;

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const game =
      over || !moves.length ? null : { size, rule, level, m: moves, s: starter, h: help };
    (game ? dash.storage.set('game', game) : dash.storage.remove('game')).catch(failed);
    dash.storage.set('record', record).catch(failed);
    dash.storage.set('games', games).catch(failed);
  }, 800);
}

function finish(result) {
  over = true;
  record[level][result] += 1;
  games = [
    { at: Date.now(), level, size, rule, result, moves: moves.length, help },
    ...games,
  ].slice(0, 30);
}

function play(i, p) {
  put(i, p);
  moves.push(i);
  hint = -1;
  const run = runAt(i, p);
  if (run) {
    line = run;
    finish(p === YOU ? 'won' : 'lost');
  } else if (moves.length === NN) finish('draw');
  save();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    const t0 = performance.now();
    const { move, depth } = think(CPU, level);
    const ms = Math.round(performance.now() - t0);
    thinking = false;
    if (move >= 0) play(move, CPU);
    $('depth').textContent = depth
      ? `The computer looked ${depth} ${depth === 1 ? 'move' : 'moves'} ahead in ${ms} ms.`
      : `The computer scored the free points in ${ms} ms.`;
    draw();
  }, 200);
}

function click(i) {
  focus = i;
  if (over || thinking || turn() !== YOU || board[i]) return;
  play(i, YOU);
  draw();
  if (!over) cpuTurn();
}

function undo() {
  if (thinking || over) return;
  let you = moves.length - 1;
  while (you >= 0 && (you % 2 === 0 ? starter : 3 - starter) !== YOU) you -= 1;
  if (you < 0) return;
  while (moves.length > you) lift(moves.pop(), moves.length % 2 === 0 ? starter : 3 - starter);
  help = true;
  hint = -1;
  line = [];
  save();
  draw();
}

function showHint() {
  if (over || thinking || turn() !== YOU) return;
  hint = think(YOU, 'Hard').move;
  help = true;
  draw();
  if (hint >= 0) {
    focus = hint;
    points[hint].focus();
  }
}

function buildBoard() {
  $('board').style.setProperty('--n', String(N));
  $('points').setAttribute('aria-label', `Board, ${N} by ${N}`);
  points = Array.from({ length: NN }, (_, i) => {
    const pt = document.createElement('button');
    pt.type = 'button';
    pt.className = 'pt';
    pt.addEventListener('click', () => click(i));
    return pt;
  });
  $('points').replaceChildren(...points);
  focus = (NN - 1) / 2;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function drawSide() {
  $('record').replaceChildren(
    ...Object.keys(LEVELS).map((l) => {
      const tr = document.createElement('tr');
      if (l === level) tr.className = 'now';
      tr.append(el('td', l), ...RESULTS.map((k) => el('td', String(record[l][k]))));
      return tr;
    }),
  );
  const label = { won: 'Won', lost: 'Lost', draw: 'Draw' };
  $('games').replaceChildren(
    ...games.map((g) => {
      const li = document.createElement('li');
      const ruleText = g.rule === 'Exactly five' ? ' · exact' : '';
      const info = `${ago(g.at)} · ${g.level} · ${g.size}${ruleText} · ${g.moves} moves${g.help ? ' · helped' : ''}`;
      li.append(el('span', label[g.result], `r ${g.result}`), el('span', info, 'info'));
      return li;
    }),
  );
  $('no-games').hidden = games.length > 0;
}

function draw() {
  const last = moves.length ? moves[moves.length - 1] : -1;
  const wins = new Set(line);
  const numbers = $('numbers').checked;
  const number = new Map(moves.map((m, k) => [m, k + 1]));
  const locked = over || thinking || turn() !== YOU;
  points.forEach((pt, i) => {
    const v = board[i];
    pt.className = `pt${v ? ` p${v}` : ''}${i === last ? ' last' : ''}${wins.has(i) ? ' win' : ''}${i === hint ? ' hint' : ''}`;
    pt.textContent = numbers && v ? String(number.get(i)) : '';
    pt.tabIndex = i === focus ? 0 : -1;
    pt.setAttribute('aria-disabled', String(locked || v !== 0));
    const who = v === YOU ? 'your stone' : v === CPU ? "computer's stone" : 'empty';
    const extra = `${i === last ? ', last move' : ''}${i === hint ? ', suggested' : ''}`;
    pt.setAttribute(
      'aria-label',
      `${name(i)}, ${who}${number.has(i) ? ` ${number.get(i)}` : ''}${extra}`,
    );
  });
  $('points').classList.toggle('numbered', numbers);
  let text = 'Your move';
  if (over && line.length)
    text = board[line[0]] === YOU ? 'Five in a row. You win!' : 'The computer wins';
  else if (over) text = 'A draw: the board is full';
  else if (thinking) text = 'The computer is thinking…';
  else if (hint >= 0) text = `Hint: try ${name(hint)}`;
  else if (!moves.length) text = 'Your move: anywhere you like';
  else if (last >= 0) text = `Computer played ${name(last)}. Your move`;
  $('status').textContent = text;
  let you = false;
  for (let k = 0; k < moves.length; k += 1)
    if ((k % 2 === 0 ? starter : 3 - starter) === YOU) you = true;
  $('undo').disabled = over || thinking || !you;
  $('hint').disabled = over || thinking;
  drawSide();
}

function newGame() {
  clearTimeout(timer);
  level = $('level').value;
  size = $('size').value;
  rule = $('rule').value;
  setup(size, rule);
  buildBoard();
  const first = $('first').value;
  if (first === 'You') starter = YOU;
  else if (first === 'Computer') starter = CPU;
  else starter = lastStarter === YOU ? CPU : YOU;
  lastStarter = starter;
  moves = [];
  over = false;
  thinking = false;
  help = false;
  hint = -1;
  line = [];
  $('depth').textContent = 'The computer has not moved yet.';
  save();
  draw();
  if (starter === CPU) cpuTurn();
}

// A saved game names its settings and the points played; anything odd starts afresh.
function resume(saved) {
  if (
    !saved ||
    !SIZES.includes(saved.size) ||
    !RULES.includes(saved.rule) ||
    !(saved.level in LEVELS) ||
    (saved.s !== YOU && saved.s !== CPU) ||
    !Array.isArray(saved.m) ||
    !saved.m.length
  )
    return false;
  setup(saved.size, saved.rule);
  starter = saved.s;
  moves = [];
  for (const i of saved.m) {
    if (!Number.isInteger(i) || i < 0 || i >= NN || board[i]) return false;
    const p = turn();
    if (runAt(i, p)) return false;
    put(i, p);
    moves.push(i);
  }
  level = saved.level;
  size = saved.size;
  rule = saved.rule;
  help = saved.h === true;
  lastStarter = starter;
  $('level').value = level;
  $('size').value = size;
  $('rule').value = rule;
  buildBoard();
  draw();
  if (turn() === CPU) cpuTurn();
  return true;
}

function options(id, list) {
  $(id).replaceChildren(...list.map((v) => el('option', v)));
  $(id).addEventListener('change', newGame);
}
options('level', Object.keys(LEVELS));
options('size', SIZES);
options('rule', RULES);
options('first', FIRSTS);
$('numbers').addEventListener('change', draw);

let armed;
function disarm() {
  clearTimeout(armed);
  armed = undefined;
  $('reset').textContent = 'Clear record';
  $('reset').classList.remove('armed');
}
$('reset').addEventListener('click', () => {
  if (!armed) {
    $('reset').textContent = 'Click again to clear';
    $('reset').classList.add('armed');
    armed = setTimeout(disarm, 3000);
    return;
  }
  disarm();
  record = emptyRecord();
  games = [];
  save();
  drawSide();
});
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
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
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  if (e.key === 'u' || e.key === 'U') undo();
  else if (e.key === 'h' || e.key === 'H') showHint();
});

function applyProps(props) {
  $('level').value = props.level in LEVELS ? props.level : 'Medium';
  $('size').value = SIZES.includes(String(props.board)) ? props.board : '15×15';
  $('rule').value = RULES.includes(String(props.rule)) ? props.rule : 'Five or more';
  $('first').value = FIRSTS.includes(String(props.first)) ? props.first : 'Take turns';
  $('numbers').checked = props.numbers === true;
}

applyProps(dash.props);
if (!resume(await dash.storage.get('game').catch(() => undefined))) newGame();
dash.onProps((props) => {
  applyProps(props);
  newGame();
});
