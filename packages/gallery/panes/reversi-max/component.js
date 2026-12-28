// Reversi against a look-ahead computer: alpha-beta over square weights and mobility, deepened
// inside a time budget and exact near the end. Four levels, three board sizes, hints, undo, a
// move list and a lead chart; the record per level and the game in progress live in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const YOU = 1;
const CPU = 2;
const WIN = 100000;
const BUDGET_MS = 140;
const LEVELS = {
  Easy: { depth: 1, tolerance: 8, random: 0.25 },
  Medium: { depth: 3, tolerance: 2, random: 0 },
  Hard: { depth: 6, tolerance: 0, random: 0 },
  Expert: { depth: 64, tolerance: 0, random: 0 },
};
const SIZES = ['6×6', '8×8', '10×10'];
const FIRSTS = ['You', 'Computer', 'Take turns'];
const RESULTS = ['won', 'lost', 'draw'];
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

let N = 8;
let W = [];
let cornerOf = new Map();

// Square weights for any size: corners high, the squares touching a corner low, edges good.
function setupSize(n) {
  N = n;
  W = [];
  cornerOf = new Map();
  for (let r = 0; r < n; r += 1)
    for (let c = 0; c < n; c += 1) {
      const er = Math.min(r, n - 1 - r);
      const ec = Math.min(c, n - 1 - c);
      let v = 1;
      if (er === 0 && ec === 0) v = 100;
      else if (er <= 1 && ec <= 1) v = er === 1 && ec === 1 ? -50 : -20;
      else if (er === 0 || ec === 0) v = 8;
      else if (er === 1 || ec === 1) v = -2;
      W.push(v);
      if (er <= 1 && ec <= 1 && (er || ec))
        cornerOf.set(r * n + c, (r < n / 2 ? 0 : n - 1) * n + (c < n / 2 ? 0 : n - 1));
    }
}

function startBoard(first) {
  const b = new Int8Array(N * N);
  const m = N / 2;
  b[(m - 1) * N + m - 1] = 3 - first;
  b[m * N + m] = 3 - first;
  b[(m - 1) * N + m] = first;
  b[m * N + m - 1] = first;
  return b;
}

function flipsFor(b, s, p) {
  if (b[s]) return [];
  const r = Math.floor(s / N);
  const c = s % N;
  const out = [];
  for (const [dr, dc] of DIRS) {
    let rr = r + dr;
    let cc = c + dc;
    let k = 0;
    while (rr >= 0 && rr < N && cc >= 0 && cc < N && b[rr * N + cc] === 3 - p) {
      rr += dr;
      cc += dc;
      k += 1;
    }
    if (k && rr >= 0 && rr < N && cc >= 0 && cc < N && b[rr * N + cc] === p)
      for (let i = 1; i <= k; i += 1) out.push((r + dr * i) * N + c + dc * i);
  }
  return out;
}

function movesFor(b, p) {
  const list = [];
  for (let s = 0; s < N * N; s += 1) {
    if (b[s]) continue;
    const flips = flipsFor(b, s, p);
    if (flips.length) list.push({ s, flips });
  }
  return list;
}

function mobility(b, p) {
  let n = 0;
  for (let s = 0; s < N * N; s += 1) if (!b[s] && flipsFor(b, s, p).length) n += 1;
  return n;
}

const weight = (b, s) => {
  const corner = cornerOf.get(s);
  return corner !== undefined && b[corner] ? 4 : W[s];
};

function finalScore(b, p) {
  let d = 0;
  for (const v of b) d += v === p ? 1 : v ? -1 : 0;
  return d > 0 ? WIN + d : d < 0 ? -WIN + d : 0;
}

function evaluate(b, p) {
  let s = 0;
  for (let i = 0; i < N * N; i += 1) if (b[i]) s += b[i] === p ? weight(b, i) : -weight(b, i);
  return s + 5 * (mobility(b, p) - mobility(b, 3 - p));
}

// Iterative deepening negamax with alpha-beta, playing moves in place and undoing them.
function search(b, p, maxDepth, tolerance) {
  const deadline = performance.now() + BUDGET_MS;
  let nodes = 0;
  let aborted = false;
  const byWeight = (x, y) => W[y.s] - W[x.s];
  const negamax = (q, depth, alpha, beta, passed) => {
    nodes += 1;
    if ((nodes & 63) === 0 && performance.now() > deadline) aborted = true;
    if (aborted) return 0;
    const list = movesFor(b, q);
    if (!list.length) {
      if (passed) return finalScore(b, q);
      return -negamax(3 - q, depth, -beta, -alpha, true);
    }
    if (depth <= 0) return evaluate(b, q);
    list.sort(byWeight);
    let best = -Infinity;
    for (const m of list) {
      b[m.s] = q;
      for (const f of m.flips) b[f] = q;
      const v = -negamax(3 - q, depth - 1, -beta, -alpha, false);
      b[m.s] = 0;
      for (const f of m.flips) b[f] = 3 - q;
      if (aborted) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  };
  let rootOrder = movesFor(b, p).sort(byWeight);
  let result = { scores: new Map(rootOrder.map((m) => [m, 0])), depth: 0, exact: false };
  const empties = b.reduce((n, v) => n + (v ? 0 : 1), 0);
  for (let d = 1; d <= Math.min(maxDepth, empties); d += 1) {
    const scores = new Map();
    let alpha = -Infinity;
    for (const m of rootOrder) {
      b[m.s] = p;
      for (const f of m.flips) b[f] = p;
      const v = -negamax(3 - p, d - 1, -Infinity, -alpha + tolerance + 1, false);
      b[m.s] = 0;
      for (const f of m.flips) b[f] = 3 - p;
      if (aborted) break;
      scores.set(m, v);
      if (v > alpha) alpha = v;
    }
    if (aborted) break;
    result = { scores, depth: d, exact: d >= empties };
    rootOrder = [...rootOrder].sort((x, y) => scores.get(y) - scores.get(x));
  }
  return result;
}

function pick(b, p, level) {
  const L = LEVELS[level];
  const list = movesFor(b, p);
  if (Math.random() < L.random)
    return { move: list[Math.floor(Math.random() * list.length)], depth: 0, top: 0, exact: false };
  const { scores, depth, exact } = search(b, p, L.depth, L.tolerance);
  const top = Math.max(...scores.values());
  const good = [...scores].filter(([, v]) => v >= top - L.tolerance).map(([m]) => m);
  return { move: good[Math.floor(Math.random() * good.length)], depth, top, exact };
}

// The record per level, checked field by field: storage holds only what was written.
const emptyRecord = () =>
  Object.fromEntries(Object.keys(LEVELS).map((l) => [l, { won: 0, lost: 0, draw: 0, best: 0 }]));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of Object.keys(LEVELS))
  for (const k of [...RESULTS, 'best']) record[l][k] = count(savedRecord?.[l]?.[k]);

let board = new Int8Array(64);
let starter = YOU;
let lastStarter = CPU;
let turn = YOU;
let history = []; // squares played, in order
let movers = []; // who played each of them
let leads = []; // your disc lead after each move
let legal = [];
let over = false;
let passed = 0;
let thinking = false;
let help = false;
let showMoves = true;
let hint = -1;
let last = -1;
let fresh = [];
let focus = 0;
let timer;
let squares = [];

const discs = (p) => board.reduce((n, v) => n + (v === p ? 1 : 0), 0);
const coord = (s) => `${'abcdefghij'[s % N]}${Math.floor(s / N) + 1}`;

function play(s) {
  const m = legal.find((x) => x.s === s);
  if (!m) return false;
  board[m.s] = turn;
  for (const f of m.flips) board[f] = turn;
  history.push(s);
  movers.push(turn);
  leads.push(discs(YOU) - discs(CPU));
  last = s;
  fresh = m.flips;
  hint = -1;
  passed = 0;
  const next = 3 - turn;
  if (movesFor(board, next).length) turn = next;
  else if (movesFor(board, turn).length) passed = next;
  else over = true;
  legal = over ? [] : movesFor(board, turn);
  return true;
}

function replay(list) {
  board = startBoard(starter);
  turn = starter;
  history = [];
  movers = [];
  leads = [];
  over = false;
  passed = 0;
  last = -1;
  hint = -1;
  legal = movesFor(board, turn);
  for (const s of Array.isArray(list) ? list : []) if (over || !play(s)) break;
  fresh = [];
}

function buildBoard() {
  const el = $('board');
  el.style.setProperty('--n', String(N));
  el.setAttribute('aria-label', `Reversi board, ${N} by ${N}`);
  squares = Array.from({ length: N * N }, (_, s) => {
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
  el.replaceChildren(...squares);
  focus = (N / 2 - 2) * N + N / 2 - 1;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const game = {
      moves: history,
      starter,
      level: $('level').value,
      size: $('size').value,
      help,
    };
    const done =
      over || !history.length ? dash.storage.remove('game') : dash.storage.set('game', game);
    done.catch(failed);
    dash.storage.set('record', record).catch(failed);
  }, 800);
}

function after() {
  if (over) {
    const d = discs(YOU) - discs(CPU);
    const r = record[$('level').value];
    r[d > 0 ? 'won' : d < 0 ? 'lost' : 'draw'] += 1;
    if (d > r.best) r.best = d;
  }
  save();
  draw();
  if (!over && turn === CPU) cpuTurn();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(
    () => {
      const { move, depth, top, exact } = pick(board, CPU, $('level').value);
      thinking = false;
      let verdict = '';
      if (exact && top > WIN - 1000) verdict = `, and it wins by ${top - WIN} with best play`;
      else if (exact && top < -(WIN - 1000)) verdict = `, and you can win by ${-top - WIN}`;
      else if (exact) verdict = ' to the end';
      $('think').textContent =
        depth === 0
          ? 'The computer moved on a hunch.'
          : `It looked ${depth} move${depth === 1 ? '' : 's'} ahead${verdict}.`;
      play(move.s);
      after();
    },
    passed === YOU ? 700 : 350,
  );
}

function undoTarget() {
  if (over || thinking) return -1;
  for (let i = movers.length - 1; i >= 0; i -= 1) if (movers[i] === YOU) return i;
  return -1;
}

function undo() {
  const n = undoTarget();
  if (n < 0) return;
  replay(history.slice(0, n));
  help = true;
  save();
  draw();
}

function showHint() {
  if (over || thinking || turn !== YOU) return;
  const { scores } = search(board, YOU, 64, 0);
  const top = Math.max(...scores.values());
  hint = [...scores].find(([, v]) => v === top)?.[0].s ?? -1;
  help = true;
  draw();
  if (hint >= 0) {
    focus = hint;
    squares[hint].focus();
  }
}

function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function drawChart() {
  const svg = $('chart');
  const max = Math.max(4, ...leads.map(Math.abs));
  const y = (v) => 20 - (v / max) * 18;
  const zero = document.createElementNS(SVG, 'line');
  zero.setAttribute('x1', '0');
  zero.setAttribute('x2', '120');
  zero.setAttribute('y1', '20');
  zero.setAttribute('y2', '20');
  zero.setAttribute('stroke', '#8a929d');
  zero.setAttribute('stroke-dasharray', '2 2');
  zero.setAttribute('vector-effect', 'non-scaling-stroke');
  /** @type {Element[]} */
  const kids = [zero];
  if (leads.length) {
    const pts = [[0, 0], ...leads.map((v, i) => [i + 1, v])];
    const px = (i) => (i / (pts.length - 1)) * 120;
    const area = document.createElementNS(SVG, 'polygon');
    area.setAttribute(
      'points',
      `0,20 ${pts.map(([i, v]) => `${px(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} 120,20`,
    );
    area.setAttribute('fill', '#c9f24d');
    area.setAttribute('fill-opacity', '0.6');
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute(
      'points',
      pts.map(([i, v]) => `${px(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
    );
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#1a1c1f');
    line.setAttribute('stroke-width', '1.5');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    kids.unshift(area);
    kids.push(line);
  }
  svg.replaceChildren(...kids);
  const now = leads.length ? leads[leads.length - 1] : 0;
  svg.setAttribute(
    'aria-label',
    `Your disc lead after each move; now ${now > 0 ? `+${now}` : String(now)}`,
  );
}

function drawSide() {
  const level = $('level').value;
  $('record').replaceChildren(
    ...Object.keys(LEVELS).map((l) => {
      const tr = document.createElement('tr');
      if (l === level) tr.className = 'now';
      const r = record[l];
      tr.append(
        el('td', l),
        ...RESULTS.map((k) => el('td', String(r[k]))),
        el('td', r.best ? `+${r.best}` : '–'),
      );
      return tr;
    }),
  );
  $('moves').replaceChildren(
    ...history.map((s, i) => {
      const li = document.createElement('li');
      const lead = leads[i];
      li.append(
        el('span', `${i + 1}.`, 'k'),
        el('span', coord(s), `who p${movers[i]}`),
        el('span', lead > 0 ? `+${lead}` : String(lead), 'd'),
      );
      return li;
    }),
  );
  $('moves').scrollTop = $('moves').scrollHeight;
  $('no-moves').hidden = history.length > 0;
  drawChart();
}

function draw() {
  const can = new Set(turn === YOU && !thinking && !over ? legal.map((m) => m.s) : []);
  squares.forEach((sq, s) => {
    const v = board[s];
    sq.className = 'sq';
    if (showMoves && can.has(s)) sq.classList.add('can');
    if (s === hint) sq.classList.add('hint');
    sq.tabIndex = s === focus ? 0 : -1;
    sq.setAttribute('aria-disabled', String(!can.has(s)));
    const kids = [];
    if (v) {
      const disc = el('span', '', `disc p${v}`);
      if (s === last) disc.classList.add('last');
      if (fresh.includes(s)) disc.classList.add('flip');
      kids.push(disc);
    }
    sq.replaceChildren(...kids);
    const what = v === YOU ? 'yours' : v === CPU ? "the computer's" : 'empty';
    sq.setAttribute(
      'aria-label',
      `${coord(s)}: ${what}${can.has(s) ? ', you can play here' : ''}${s === hint ? ', suggested' : ''}`,
    );
  });
  const you = discs(YOU);
  const cpu = discs(CPU);
  let text = 'Your move';
  if (over && you > cpu) text = `You win, ${you} to ${cpu}!`;
  else if (over && you < cpu) text = `The computer wins, ${cpu} to ${you}`;
  else if (over) text = `A draw, ${you} each`;
  else if (passed === YOU) text = 'You have no move, so the computer plays again';
  else if (thinking) text = 'The computer is thinking…';
  else if (hint >= 0) text = `Hint: try ${coord(hint)}`;
  else if (passed === CPU) text = 'The computer has no move and passes. Your move';
  $('status').textContent = text;
  $('d-you').textContent = String(you);
  $('d-cpu').textContent = String(cpu);
  $('undo').disabled = undoTarget() < 0;
  $('hint').disabled = over || thinking || turn !== YOU;
  drawSide();
}

function newGame() {
  clearTimeout(timer);
  thinking = false;
  const size = $('size').value;
  setupSize(Number(size.split('×')[0]));
  buildBoard();
  const first = $('first').value;
  if (first === 'You') starter = YOU;
  else if (first === 'Computer') starter = CPU;
  else starter = lastStarter === YOU ? CPU : YOU;
  lastStarter = starter;
  help = false;
  replay([]);
  $('think').textContent = '';
  save();
  draw();
  if (turn === CPU) cpuTurn();
}

function options(id, list) {
  $(id).replaceChildren(...list.map((v) => el('option', v)));
  $(id).addEventListener('change', newGame);
}
options('level', Object.keys(LEVELS));
options('size', SIZES);
options('first', FIRSTS);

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
  save();
  drawSide();
});
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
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
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  if (e.key === 'u' || e.key === 'U') undo();
  else if (e.key === 'h' || e.key === 'H') showHint();
});

const pickOf = (list, v, fallback) => (list.includes(v) ? v : fallback);
function applyProps(props, saved) {
  showMoves = props.showMoves !== false;
  const from = saved ?? props;
  $('level').value = pickOf(Object.keys(LEVELS), from.level, 'Medium');
  $('size').value = pickOf(SIZES, saved ? saved.size : props.board, '8×8');
  $('first').value = pickOf(FIRSTS, props.first, 'Take turns');
  if (!saved) {
    newGame();
    return;
  }
  setupSize(Number($('size').value.split('×')[0]));
  buildBoard();
  starter = saved.starter === CPU ? CPU : YOU;
  lastStarter = starter;
  help = saved.help === true;
  replay(saved.moves);
  if (over || !history.length) {
    newGame();
    return;
  }
  draw();
  if (turn === CPU) cpuTurn();
}

const savedGame = /** @type {any} */ (await dash.storage.get('game').catch(() => undefined));
dash.onProps((props) => applyProps(props, null));
applyProps(dash.props, savedGame && typeof savedGame === 'object' ? savedGame : null);
