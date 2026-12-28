// Checkers against a computer with four levels, or two players on one screen, with required or
// optional captures and short or flying kings. An alpha-beta search (captures followed to the
// end, deepened inside a time budget) plays and hints; the record and the game live in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const LIME = 1; // bottom, moves up; you, against the computer
const INK = -1; // top, moves down; the computer
const WIN = 100000;
const BUDGET_MS = 140;
const DRAW_PLIES = 80;
const LEVELS = {
  Easy: { depth: 2, tolerance: 40, random: 0.2 },
  Medium: { depth: 4, tolerance: 10, random: 0 },
  Hard: { depth: 8, tolerance: 0, random: 0 },
  Expert: { depth: 40, tolerance: 0, random: 0 },
};
const MODES = ['Against the computer', 'Two players'];
const CAPTURES = ['Required', 'Optional'];
const KINGS = ['Short', 'Flying'];
const FIRSTS = ['You', 'Computer', 'Take turns'];
const RESULTS = ['won', 'lost', 'draw'];
const DIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

const rules = { required: true, flying: false };
const dark = (s) => ((s >> 3) + (s & 7)) % 2 === 1;
const inside = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const forward = (side) => (side === LIME ? -1 : 1);
const crownRow = (side) => (side === LIME ? 0 : 7);
const num = (s) => (s >> 3) * 4 + ((s & 7) >> 1) + 1; // squares 1 to 32 from the top

function startBoard() {
  const b = new Int8Array(64);
  for (let s = 0; s < 64; s += 1) {
    if (!dark(s)) continue;
    if (s >> 3 < 3) b[s] = INK;
    else if (s >> 3 > 4) b[s] = LIME;
  }
  return b;
}

// Every way to keep jumping from s. Taken pieces stay on the board until the move ends, so they
// block and can't be jumped twice; a man that is crowned stops there.
function jumps(b, s, side, king, path, caps, out) {
  const r = s >> 3;
  const c = s & 7;
  let more = false;
  for (const [dr, dc] of DIRS) {
    if (!king && dr !== forward(side)) continue;
    let mr = r + dr;
    let mc = c + dc;
    if (king && rules.flying)
      while (inside(mr, mc) && b[mr * 8 + mc] === 0) {
        mr += dr;
        mc += dc;
      }
    if (!inside(mr, mc)) continue;
    const m = mr * 8 + mc;
    if (b[m] * side >= 0 || caps.includes(m)) continue;
    let lr = mr + dr;
    let lc = mc + dc;
    while (inside(lr, lc) && b[lr * 8 + lc] === 0) {
      const l = lr * 8 + lc;
      more = true;
      if (!king && lr === crownRow(side)) out.push({ path: [...path, l], caps: [...caps, m] });
      else jumps(b, l, side, king, [...path, l], [...caps, m], out);
      if (!(king && rules.flying)) break;
      lr += dr;
      lc += dc;
    }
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
    if (caps.length && rules.required) continue;
    for (const [dr, dc] of DIRS) {
      if (!king && dr !== forward(side)) continue;
      let r = (s >> 3) + dr;
      let c = (s & 7) + dc;
      while (inside(r, c) && b[r * 8 + c] === 0) {
        steps.push({ path: [s, r * 8 + c], caps: [] });
        if (!(king && rules.flying)) break;
        r += dr;
        c += dc;
      }
    }
  }
  if (caps.length && rules.required) return caps;
  return caps.concat(steps);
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
  const kingValue = rules.flying ? 260 : 165;
  let s = 0;
  for (let i = 0; i < 64; i += 1) {
    const p = b[i];
    if (!p) continue;
    const r = i >> 3;
    const c = i & 7;
    let v;
    if (Math.abs(p) === 2) v = kingValue;
    else {
      v = 100 + (p > 0 ? 7 - r : r) * 3;
      if (r === (p > 0 ? 7 : 0)) v += 6;
    }
    if (r >= 2 && r <= 5 && c >= 2 && c <= 5) v += 4;
    s += p > 0 ? v : -v;
  }
  return s * side;
}

// Iterative deepening negamax with alpha-beta. Past the depth limit only captures are followed;
// when captures are optional the side to move may also stop there.
function search(b, side, maxDepth, tolerance) {
  const deadline = performance.now() + BUDGET_MS;
  let nodes = 0;
  let aborted = false;
  const negamax = (pos, q, depth, alpha, beta, ply) => {
    nodes += 1;
    if ((nodes & 511) === 0 && performance.now() > deadline) aborted = true;
    if (aborted) return 0;
    let list = legalMoves(pos, q);
    if (!list.length) return -WIN + ply;
    let best = -Infinity;
    if (depth <= 0) {
      const takes = list.filter((m) => m.caps.length);
      const stand = evaluate(pos, q);
      if (!takes.length || depth < -8) return stand;
      if (takes.length < list.length) {
        if (stand >= beta) return stand;
        best = stand;
        if (stand > alpha) alpha = stand;
      }
      list = takes;
    }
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
  rootOrder.sort((x, y) => y.caps.length - x.caps.length);
  let result = { scores: new Map(rootOrder.map((m) => [m, 0])), depth: 0 };
  for (let d = 1; d <= maxDepth; d += 1) {
    const scores = new Map();
    let alpha = -Infinity;
    for (const m of rootOrder) {
      const v = -negamax(apply(b, m), -side, d - 1, -Infinity, -alpha + tolerance + 1, 1);
      if (aborted) break;
      scores.set(m, v);
      if (v > alpha) alpha = v;
    }
    if (aborted) break;
    result = { scores, depth: d };
    rootOrder = [...rootOrder].sort((x, y) => scores.get(y) - scores.get(x));
    if (Math.abs(alpha) > WIN - 200) break;
  }
  return result;
}

function pick(b, side, level) {
  const L = LEVELS[level];
  const list = legalMoves(b, side);
  if (list.length === 1) return { move: list[0], depth: 0, top: 0 };
  if (Math.random() < L.random)
    return { move: list[Math.floor(Math.random() * list.length)], depth: 0, top: 0 };
  const { scores, depth } = search(b, side, L.depth, L.tolerance);
  const top = Math.max(...scores.values());
  const good = [...scores].filter(([, v]) => v >= top - L.tolerance).map(([m]) => m);
  return { move: good[Math.floor(Math.random() * good.length)], depth, top };
}

// The record per level, checked field by field: storage holds only what was written.
const emptyRecord = () =>
  Object.fromEntries(Object.keys(LEVELS).map((l) => [l, { won: 0, lost: 0, draw: 0 }]));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of Object.keys(LEVELS))
  for (const k of RESULTS) record[l][k] = count(savedRecord?.[l]?.[k]);

let board = startBoard();
let starter = LIME;
let lastStarter = INK;
let turn = LIME;
let history = [];
let notes = [];
let quiet = 0;
let legal = [];
let prefix = [];
let over = ''; // 'lime', 'ink' or 'draw' once the game ends
let thinking = false;
let help = false;
let hint = [];
let last = [];
let focus = 40;
let timer;

const twoPlayers = () => $('mode').value === 'Two players';
const human = (side) => twoPlayers() || side === LIME;
const sideAt = (ply) => (ply % 2 === 0 ? starter : -starter);
const name = (side) => (side === LIME ? 'Lime' : 'Ink');

function play(m) {
  const p = board[m.path[0]];
  quiet = m.caps.length || Math.abs(p) === 1 ? 0 : quiet + 1;
  board = apply(board, m);
  history.push(m.path);
  notes.push(m.path.map(num).join(m.caps.length ? 'x' : '-'));
  last = m.path;
  turn = -turn;
  prefix = [];
  hint = [];
  legal = legalMoves(board, turn);
  if (!legal.length) over = turn === LIME ? 'ink' : 'lime';
  else if (quiet >= DRAW_PLIES) over = 'draw';
}

function replay(list) {
  board = startBoard();
  turn = starter;
  history = [];
  notes = [];
  quiet = 0;
  over = '';
  last = [];
  prefix = [];
  hint = [];
  legal = legalMoves(board, turn);
  for (const path of Array.isArray(list) ? list : []) {
    if (over || !Array.isArray(path)) break;
    const m = legal.find(
      (x) => x.path.length === path.length && x.path.every((s, i) => s === path[i]),
    );
    if (!m) break;
    play(m);
  }
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const game = {
      moves: history,
      starter,
      mode: $('mode').value,
      level: $('level').value,
      captures: $('captures').value,
      kings: $('kings').value,
      help,
    };
    const done =
      over || !history.length ? dash.storage.remove('game') : dash.storage.set('game', game);
    done.catch(failed);
    dash.storage.set('record', record).catch(failed);
  }, 800);
}

function after() {
  if (over && !twoPlayers()) {
    const result = over === 'draw' ? 'draw' : over === 'lime' ? 'won' : 'lost';
    record[$('level').value][result] += 1;
  }
  save();
  draw();
  if (!over && !human(turn)) cpuTurn();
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
  if (over || thinking || !human(turn)) return;
  if (board[s] * turn > 0 && prefix.length <= 1) {
    prefix = legal.some((m) => m.path[0] === s) ? [s] : [];
    if (!prefix.length && rules.required && legal[0]?.caps.length)
      $('status').textContent = 'A capture is required';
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
  after();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    const { move, depth, top } = pick(board, turn, $('level').value);
    thinking = false;
    let verdict = '';
    if (top > WIN - 200) verdict = ' and sees a forced win';
    else if (top < -(WIN - 200)) verdict = ' and sees you can win';
    $('think').textContent =
      depth === 0
        ? 'The computer moved without searching.'
        : `The computer looked ${depth} move${depth === 1 ? '' : 's'} ahead${verdict}.`;
    play(move);
    after();
  }, 300);
}

function undoTarget() {
  if (over || thinking || !history.length) return -1;
  if (twoPlayers()) return history.length - 1;
  for (let n = history.length - 1; n >= 0; n -= 1) if (sideAt(n) === LIME) return n;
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
  if (over || thinking || !human(turn)) return;
  const { scores } = search(board, turn, 40, 0);
  const top = Math.max(...scores.values());
  const best = [...scores].find(([, v]) => v === top)?.[0];
  hint = best ? [best.path[0], best.path[best.path.length - 1]] : [];
  prefix = [];
  help = true;
  draw();
}

function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function drawSide() {
  const level = $('level').value;
  $('record').replaceChildren(
    ...Object.keys(LEVELS).map((l) => {
      const tr = document.createElement('tr');
      if (l === level && !twoPlayers()) tr.className = 'now';
      tr.append(el('td', l), ...RESULTS.map((k) => el('td', String(record[l][k]))));
      return tr;
    }),
  );
  // Numbered moves, Lime's in the first column; a game the computer starts opens with "…".
  const cells = starter === INK ? ['…', ...notes] : notes;
  const rows = [];
  for (let i = 0; i < cells.length; i += 2) {
    const li = document.createElement('li');
    const a = cells[i];
    const b = cells[i + 1] ?? '';
    li.append(
      el('span', `${i / 2 + 1}.`, 'k'),
      el('span', a, a.includes('x') ? 'x' : ''),
      el('span', b, b.includes('x') ? 'x' : ''),
    );
    rows.push(li);
  }
  $('moves').replaceChildren(...rows);
  $('moves').scrollTop = $('moves').scrollHeight;
  $('no-moves').hidden = notes.length > 0;
}

function pieceLabel(p) {
  if (!p) return 'empty';
  return `${name(Math.sign(p))} ${Math.abs(p) === 2 ? 'king' : 'man'}`;
}

function draw() {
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
  const myTurn = !over && !thinking && human(turn);
  const movable = new Set(myTurn ? legal.map((m) => m.path[0]) : []);
  let lime = 0;
  let ink = 0;
  squares.forEach((sq, s) => {
    if (!dark(s)) return;
    const p = shown[s];
    if (p > 0) lime += 1;
    if (p < 0) ink += 1;
    sq.className = 'sq';
    if (last.includes(s)) sq.classList.add('trail');
    if (hint.includes(s)) sq.classList.add('hint');
    if (prefix.length && s === prefix[prefix.length - 1]) sq.classList.add('sel');
    if (targets.has(s)) sq.classList.add('to');
    sq.tabIndex = s === focus ? 0 : -1;
    const kids = [el('span', String(num(s)), 'n')];
    if (p) {
      const pc = el('span', '', `pc ${p > 0 ? 'p1' : 'p2'}`);
      if (Math.abs(p) === 2) pc.classList.add('king');
      if (taken.includes(s)) pc.classList.add('taken');
      if (!prefix.length && movable.has(s)) pc.classList.add('can');
      kids.push(pc);
    }
    sq.replaceChildren(...kids);
    sq.setAttribute(
      'aria-label',
      `Square ${num(s)}: ${pieceLabel(p)}${targets.has(s) ? ', move here' : ''}${hint.includes(s) ? ', suggested' : ''}`,
    );
  });
  const two = twoPlayers();
  let text;
  if (over === 'draw') text = 'A draw: 40 moves each without a capture';
  else if (over && two) text = `${name(over === 'lime' ? LIME : INK)} wins!`;
  else if (over) text = over === 'lime' ? 'You win! The computer has no move' : 'The computer wins';
  else if (thinking) text = 'The computer is thinking…';
  else {
    const who = two ? `${name(turn)} to move` : 'Your move';
    if (prefix.length > 1) text = 'Keep jumping';
    else if (prefix.length) text = 'Pick a marked square';
    else if (hint.length) text = `Hint: ${num(hint[0])} to ${num(hint[1])}`;
    else if (rules.required && legal[0]?.caps.length) text = `${who}: a capture is required`;
    else text = who;
  }
  $('status').textContent = text;
  $('count').textContent = `Lime ${lime} · Ink ${ink}`;
  $('undo').disabled = undoTarget() < 0;
  $('hint').disabled = !myTurn;
  for (const id of ['level', 'first']) $(id).disabled = two;
  drawSide();
}

function newGame() {
  clearTimeout(timer);
  thinking = false;
  rules.required = $('captures').value !== 'Optional';
  rules.flying = $('kings').value === 'Flying';
  const first = $('first').value;
  if (twoPlayers() || first === 'You') starter = LIME;
  else if (first === 'Computer') starter = INK;
  else starter = lastStarter === LIME ? INK : LIME;
  lastStarter = starter;
  help = false;
  replay([]);
  $('think').textContent = '';
  save();
  draw();
  if (!human(turn)) cpuTurn();
}

function options(id, list) {
  $(id).replaceChildren(...list.map((v) => el('option', v)));
  $(id).addEventListener('change', newGame);
}
options('mode', MODES);
options('level', Object.keys(LEVELS));
options('captures', CAPTURES);
options('kings', KINGS);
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
  if (e.key === 'Escape') {
    prefix = [];
    draw();
    return;
  }
  const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -2], ArrowRight: [0, 2] }[e.key];
  if (!d) return;
  e.preventDefault();
  const r = (focus >> 3) + d[0];
  let c = (focus & 7) + d[1];
  if (d[0]) c += c < 7 ? 1 : -1;
  if (!inside(r, c)) return;
  focus = r * 8 + c;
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
  const from = saved ?? props;
  $('mode').value = pickOf(MODES, from.mode, MODES[0]);
  $('level').value = pickOf(Object.keys(LEVELS), from.level, 'Medium');
  $('captures').value = pickOf(CAPTURES, from.captures, 'Required');
  $('kings').value = pickOf(KINGS, from.kings, 'Short');
  $('first').value = pickOf(FIRSTS, props.first, 'Take turns');
  if (!saved) {
    newGame();
    return;
  }
  rules.required = $('captures').value !== 'Optional';
  rules.flying = $('kings').value === 'Flying';
  starter = saved.starter === INK && !twoPlayers() ? INK : LIME;
  lastStarter = starter;
  help = saved.help === true;
  replay(saved.moves);
  if (over || !history.length) {
    newGame();
    return;
  }
  draw();
  if (!human(turn)) cpuTurn();
}

const savedGame = /** @type {any} */ (await dash.storage.get('game').catch(() => undefined));
dash.onProps((props) => applyProps(props, null));
applyProps(dash.props, savedGame && typeof savedGame === 'object' ? savedGame : null);
