// Checkers on an 8×8 board against the computer: captures are required, jumps chain, men that
// reach the far row are crowned. The computer runs a short alpha-beta search (captures searched to
// the end); the game in progress and your record are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 1; // lime, starts at the bottom and moves up
const CPU = -1;
const WIN = 100000;
const BUDGET_MS = 120;
const DEPTH = 4;
const DRAW_PLIES = 80; // 40 moves each with no capture and no man moved
const DIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

const dark = (s) => ((s >> 3) + (s & 7)) % 2 === 1;
const forward = (side) => (side === YOU ? -1 : 1);
const crownRow = (side) => (side === YOU ? 0 : 7);

function startBoard() {
  const b = new Int8Array(64);
  for (let s = 0; s < 64; s += 1) {
    if (!dark(s)) continue;
    if (s >> 3 < 3) b[s] = CPU;
    else if (s >> 3 > 4) b[s] = YOU;
  }
  return b;
}

// Every way to keep jumping from s; a man that is crowned stops there.
function jumps(b, s, side, king, path, caps, out) {
  const r = s >> 3;
  const c = s & 7;
  let more = false;
  for (const [dr, dc] of DIRS) {
    if (!king && dr !== forward(side)) continue;
    const lr = r + 2 * dr;
    const lc = c + 2 * dc;
    if (lr < 0 || lr > 7 || lc < 0 || lc > 7) continue;
    const m = (r + dr) * 8 + c + dc;
    const l = lr * 8 + lc;
    if (b[m] * side >= 0 || caps.includes(m) || b[l] !== 0) continue;
    more = true;
    if (!king && lr === crownRow(side)) out.push({ path: [...path, l], caps: [...caps, m] });
    else jumps(b, l, side, king, [...path, l], [...caps, m], out);
  }
  if (!more && caps.length) out.push({ path, caps });
}

function legalMoves(b, side) {
  const caps = [];
  const steps = [];
  for (let s = 0; s < 64; s += 1) {
    const p = b[s];
    if (p * side <= 0) continue;
    const king = Math.abs(p) === 2;
    b[s] = 0;
    jumps(b, s, side, king, [s], [], caps);
    b[s] = p;
    if (caps.length) continue;
    const r = s >> 3;
    const c = s & 7;
    for (const [dr, dc] of DIRS) {
      if (!king && dr !== forward(side)) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr > 7 || nc < 0 || nc > 7 || b[nr * 8 + nc] !== 0) continue;
      steps.push({ path: [s, nr * 8 + nc], caps: [] });
    }
  }
  return caps.length ? caps : steps;
}

function apply(b, m) {
  const n = b.slice();
  const from = m.path[0];
  const to = m.path[m.path.length - 1];
  let p = n[from];
  n[from] = 0;
  for (const x of m.caps) n[x] = 0;
  if (Math.abs(p) === 1 && to >> 3 === crownRow(Math.sign(p))) p *= 2;
  n[to] = p;
  return n;
}

// Material, how far the men have come, the middle and a guarded back row, from side's view.
function evaluate(b, side) {
  let s = 0;
  for (let i = 0; i < 64; i += 1) {
    const p = b[i];
    if (!p) continue;
    const r = i >> 3;
    const c = i & 7;
    let v;
    if (Math.abs(p) === 2) v = 165;
    else {
      v = 100 + (p > 0 ? 7 - r : r) * 3;
      if (r === (p > 0 ? 7 : 0)) v += 6;
    }
    if (r >= 2 && r <= 5 && c >= 2 && c <= 5) v += 4;
    s += p > 0 ? v : -v;
  }
  return s * side;
}

// Iterative deepening negamax with alpha-beta; open captures are followed past the depth limit.
function search(b, side, maxDepth) {
  const deadline = performance.now() + BUDGET_MS;
  let nodes = 0;
  let aborted = false;
  const negamax = (pos, q, depth, alpha, beta, ply) => {
    nodes += 1;
    if ((nodes & 511) === 0 && performance.now() > deadline) aborted = true;
    if (aborted) return 0;
    const list = legalMoves(pos, q);
    if (!list.length) return -WIN + ply;
    if (depth <= 0 && (!list[0].caps.length || depth < -8)) return evaluate(pos, q);
    let best = -Infinity;
    for (const m of list) {
      const v = -negamax(apply(pos, m), -q, depth - 1, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  };
  let rootOrder = legalMoves(b, side);
  let scores = new Map(rootOrder.map((m) => [m, 0]));
  for (let d = 1; d <= maxDepth; d += 1) {
    const next = new Map();
    let alpha = -Infinity;
    for (const m of rootOrder) {
      const v = -negamax(apply(b, m), -side, d - 1, -Infinity, -alpha + 12, 1);
      if (aborted) break;
      next.set(m, v);
      if (v > alpha) alpha = v;
    }
    if (aborted) break;
    scores = next;
    rootOrder = [...rootOrder].sort((x, y) => next.get(y) - next.get(x));
    if (Math.abs(alpha) > WIN - 100) break;
  }
  return scores;
}

// The computer plays one of its best moves, picked at random among those within a few points.
function pickMove(b) {
  const scores = search(b, CPU, DEPTH);
  const top = Math.max(...scores.values());
  const good = [...scores].filter(([, v]) => v >= top - 8).map(([m]) => m);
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
let history = []; // every move played, as its path of squares
let quiet = 0;
let legal = [];
let prefix = []; // the squares of your move chosen so far
let over = '';
let thinking = false;
let showMoves = true;
let last = [];
let focus = 40;
let newArmed = 0;
let timer;

function play(m) {
  const p = board[m.path[0]];
  quiet = m.caps.length || Math.abs(p) === 1 ? 0 : quiet + 1;
  board = apply(board, m);
  history.push(m.path);
  last = m.path;
  turn = -turn;
  prefix = [];
  legal = legalMoves(board, turn);
  if (!legal.length) over = turn === YOU ? 'lost' : 'won';
  else if (quiet >= DRAW_PLIES) over = 'draw';
}

// A saved game is the list of moves; each one is replayed and must be legal.
function restore(saved) {
  board = startBoard();
  turn = YOU;
  history = [];
  quiet = 0;
  over = '';
  last = [];
  legal = legalMoves(board, turn);
  if (!Array.isArray(saved?.moves)) return;
  for (const path of saved.moves) {
    if (over || !Array.isArray(path)) break;
    const m = legal.find(
      (x) => x.path.length === path.length && x.path.every((s, i) => s === path[i]),
    );
    if (!m) break;
    play(m);
  }
  if (over) restore(null);
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const done = over ? dash.storage.remove('game') : dash.storage.set('game', { moves: history });
    done.catch(failed);
    dash.storage.set('record', record).catch(failed);
  }, 800);
}

function finish() {
  if (over) record[over] += 1;
}

const squares = [];
for (let s = 0; s < 64; s += 1) {
  if (!dark(s)) {
    const span = document.createElement('span');
    span.className = 'sq';
    squares.push(span);
    continue;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sq';
  button.addEventListener('click', () => {
    focus = s;
    choose(s);
  });
  button.addEventListener('focus', () => {
    focus = s;
  });
  squares.push(button);
}
$('board').replaceChildren(...squares);

const startsWith = (path, pre) => pre.every((s, i) => path[i] === s);

function choose(s) {
  if (over || thinking || turn !== YOU) return;
  const own = board[s] * YOU > 0;
  if (own && prefix.length <= 1) {
    prefix = legal.some((m) => m.path[0] === s) ? [s] : [];
    if (!prefix.length && legal[0]?.caps.length) $('status').textContent = 'A capture is required';
    else draw();
    return;
  }
  if (!prefix.length) return;
  const next = [...prefix, s];
  const fits = legal.filter((m) => startsWith(m.path, next));
  if (!fits.length) return;
  const done = fits.find((m) => m.path.length === next.length);
  if (!done) {
    prefix = next;
    draw();
    return;
  }
  play(done);
  finish();
  save();
  draw();
  if (!over) cpuTurn();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    thinking = false;
    play(legal.length === 1 ? legal[0] : pickMove(board));
    finish();
    save();
    draw();
  }, 350);
}

function pieceLabel(p) {
  if (!p) return 'empty';
  return `${p > 0 ? 'your' : "computer's"} ${Math.abs(p) === 2 ? 'king' : 'man'}`;
}

function draw() {
  // While you are partway through a jump, show the piece where it is and its captures faded.
  let shown = board;
  let taken = [];
  if (prefix.length > 1) {
    const m = legal.find((x) => startsWith(x.path, prefix));
    taken = m ? m.caps.slice(0, prefix.length - 1) : [];
    shown = board.slice();
    shown[prefix[prefix.length - 1]] = board[prefix[0]];
    shown[prefix[0]] = 0;
  }
  const targets = new Set(
    prefix.length
      ? legal.filter((m) => startsWith(m.path, prefix)).map((m) => m.path[prefix.length])
      : [],
  );
  const movable = new Set(turn === YOU && !over && !thinking ? legal.map((m) => m.path[0]) : []);
  squares.forEach((el, s) => {
    if (!dark(s)) return;
    const p = shown[s];
    el.className = 'sq';
    if (last.includes(s)) el.classList.add('trail');
    if (prefix.length && s === prefix[prefix.length - 1]) el.classList.add('sel');
    if (targets.has(s)) el.classList.add('to');
    el.tabIndex = s === focus ? 0 : -1;
    const kids = [];
    if (p) {
      const pc = document.createElement('span');
      pc.className = `pc ${p > 0 ? 'p1' : 'p2'}`;
      if (Math.abs(p) === 2) pc.classList.add('king');
      if (taken.includes(s)) pc.classList.add('taken');
      if (showMoves && !prefix.length && movable.has(s)) pc.classList.add('can');
      kids.push(pc);
    }
    el.replaceChildren(...kids);
    el.setAttribute(
      'aria-label',
      `Row ${8 - (s >> 3)}, column ${(s & 7) + 1}: ${pieceLabel(p)}${targets.has(s) ? ', move here' : ''}`,
    );
  });
  let text = 'Your move';
  if (over === 'won') text = 'You win! The computer has no move';
  else if (over === 'lost') text = 'The computer wins';
  else if (over === 'draw') text = 'A draw: 40 moves each without a capture';
  else if (thinking) text = 'The computer is thinking…';
  else if (prefix.length > 1) text = 'Keep jumping';
  else if (prefix.length) text = 'Pick a marked square';
  else if (legal[0]?.caps.length) text = 'Your move: a capture is required';
  $('status').textContent = text;
  $('s-you').textContent = String(record.won);
  $('s-draw').textContent = String(record.draw);
  $('s-cpu').textContent = String(record.lost);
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
  prefix = [];
  restore(null);
  save();
  draw();
}

$('new').addEventListener('click', newGame);
$('board').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    prefix = [];
    draw();
    return;
  }
  const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -2], ArrowRight: [0, 2] }[e.key];
  if (!d) return;
  e.preventDefault();
  let r = (focus >> 3) + d[0];
  let c = (focus & 7) + d[1];
  if (d[0]) c += c < 7 ? 1 : -1;
  if (r < 0 || r > 7 || c < 0 || c > 7) return;
  focus = r * 8 + c;
  draw();
  squares[focus].focus();
});

restore(await dash.storage.get('game').catch(() => undefined));

function applyProps(props) {
  showMoves = props.showMoves !== false;
  draw();
}
dash.onProps(applyProps);
applyProps(dash.props);
if (turn === CPU && !over) cpuTurn();
