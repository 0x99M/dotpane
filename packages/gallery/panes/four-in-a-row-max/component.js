// Four in a row against a look-ahead computer: an alpha-beta search, deepened step by step until a
// 140 ms budget runs out, scores every open line of four. Four levels, four board sizes, undo and
// hints; the record per level and the last 30 games are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 1;
const CPU = 2;
const WIN = 1000000;
const BUDGET_MS = 140;
const LEVELS = {
  Easy: { depth: 2, tolerance: 0, random: 0.3 },
  Medium: { depth: 4, tolerance: 6, random: 0 },
  Hard: { depth: 7, tolerance: 0, random: 0 },
  Expert: { depth: 42, tolerance: 0, random: 0 },
};
const SIZES = ['6×5', '7×6', '8×7', '9×7'];
const FIRSTS = ['You', 'Computer', 'Take turns'];
const RESULTS = ['won', 'lost', 'draw'];
const DV = [1, 0, 0, 1, 1, 1, 1, -1]; // the four directions, as dc, dr pairs
const WEIGHT = [0, 1, 8, 60, 0]; // an open line of four with 1, 2 or 3 discs of one side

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
      RESULTS.includes(g.result) &&
      Number.isInteger(g.moves),
  )
  .slice(0, 30);

let C = 7;
let R = 6;
let cells = new Int8Array(C * R); // cells[c * R + r], row 0 at the bottom
let heights = new Int8Array(C);
let windows = new Int16Array(0); // every line of four, as four cell indices
let centre = [];
let order = []; // columns from the middle out, the order the search tries them
let columns = [];
let moves = [];
let starter = YOU;
let lastStarter = CPU;
let turn = YOU;
let over = false;
let thinking = false;
let help = false;
let hint = -1;
let line = [];
let last = null;
let focusCol = 3;
let timer;

function setup(size) {
  [C, R] = size.split('×').map(Number);
  cells = new Int8Array(C * R);
  heights = new Int8Array(C);
  const w = [];
  for (let c = 0; c < C; c += 1)
    for (let r = 0; r < R; r += 1)
      for (let d = 0; d < 8; d += 2) {
        const ec = c + DV[d] * 3;
        const er = r + DV[d + 1] * 3;
        if (ec < 0 || ec >= C || er < 0 || er >= R) continue;
        for (let k = 0; k < 4; k += 1) w.push((c + DV[d] * k) * R + r + DV[d + 1] * k);
      }
  windows = Int16Array.from(w);
  const mid = (C - 1) / 2;
  centre = Array.from({ length: C }, (_, c) => (C / 2 - Math.abs(c - mid)) * 1.5);
  order = [...Array(C).keys()].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  focusCol = Math.floor(mid);
  const board = $('board');
  board.style.setProperty('--cols', String(C));
  board.style.setProperty('--rows', String(R));
  board.setAttribute('aria-label', `Board of ${C} columns and ${R} rows`);
  columns = Array.from({ length: C }, (_, c) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'col';
    for (let r = R - 1; r >= 0; r -= 1) {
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
  board.replaceChildren(...columns);
  roving();
}

function run(c, r, dc, dr, p) {
  let n = 0;
  let x = c + dc;
  let y = r + dr;
  while (x >= 0 && x < C && y >= 0 && y < R && cells[x * R + y] === p) {
    n += 1;
    x += dc;
    y += dr;
  }
  return n;
}

function winAt(c, r, p) {
  for (let d = 0; d < 8; d += 2)
    if (1 + run(c, r, DV[d], DV[d + 1], p) + run(c, r, -DV[d], -DV[d + 1], p) >= 4) return true;
  return false;
}

function lineAt(c, r, p) {
  for (let d = 0; d < 8; d += 2) {
    const cells4 = [[c, r]];
    for (const s of [1, -1]) {
      const n = run(c, r, DV[d] * s, DV[d + 1] * s, p);
      for (let k = 1; k <= n; k += 1) cells4.push([c + DV[d] * s * k, r + DV[d + 1] * s * k]);
    }
    if (cells4.length >= 4) return cells4;
  }
  return [];
}

// The position from p's side: open lines of four weighted by their discs, plus the middle.
function evaluate(p) {
  let s = 0;
  for (let i = 0; i < windows.length; i += 4) {
    let a = 0;
    let b = 0;
    for (let k = 0; k < 4; k += 1) {
      const v = cells[windows[i + k]];
      if (v === p) a += 1;
      else if (v !== 0) b += 1;
    }
    if (a === 0) s -= WEIGHT[b];
    else if (b === 0) s += WEIGHT[a];
  }
  for (let c = 0; c < C; c += 1)
    for (let r = 0; r < heights[c]; r += 1) s += cells[c * R + r] === p ? centre[c] : -centre[c];
  return s;
}

// Iterative deepening negamax with alpha-beta. Returns the root scores of the deepest search
// that finished inside the budget. With `exact`, every root move is searched with a full window
// so near-equal moves can be told apart.
function search(p, maxDepth, exact) {
  const deadline = performance.now() + BUDGET_MS;
  let nodes = 0;
  let aborted = false;
  const free = C * R - moves.length;
  const negamax = (depth, alpha, beta, q, ply) => {
    nodes += 1;
    if ((nodes & 1023) === 0 && performance.now() > deadline) aborted = true;
    if (aborted) return 0;
    if (depth === 0) return evaluate(q);
    let best = -Infinity;
    for (const c of order) {
      const r = heights[c];
      if (r >= R) continue;
      cells[c * R + r] = q;
      heights[c] += 1;
      const v = winAt(c, r, q) ? WIN - ply : -negamax(depth - 1, -beta, -alpha, 3 - q, ply + 1);
      heights[c] -= 1;
      cells[c * R + r] = 0;
      if (aborted) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best === -Infinity ? 0 : best;
  };
  let rootOrder = order.filter((c) => heights[c] < R);
  let result = { scores: new Map(rootOrder.map((c) => [c, 0])), depth: 0 };
  for (let d = 1; d <= Math.min(maxDepth, free); d += 1) {
    const scores = new Map();
    let alpha = -Infinity;
    for (const c of rootOrder) {
      const r = heights[c];
      cells[c * R + r] = p;
      heights[c] += 1;
      const v = winAt(c, r, p)
        ? WIN - 1
        : -negamax(d - 1, -Infinity, exact ? Infinity : -alpha, 3 - p, 2);
      heights[c] -= 1;
      cells[c * R + r] = 0;
      if (aborted) break;
      scores.set(c, v);
      if (v > alpha) alpha = v;
    }
    if (aborted) break;
    result = { scores, depth: d };
    rootOrder = [...rootOrder].sort((a, b) => scores.get(b) - scores.get(a));
    if (Math.abs(alpha) > WIN - 100) break; // the outcome is decided
  }
  return result;
}

function pick(p, level) {
  const L = LEVELS[level];
  const free = order.filter((c) => heights[c] < R);
  if (Math.random() < L.random)
    return { col: free[Math.floor(Math.random() * free.length)], depth: 0, top: 0 };
  const { scores, depth } = search(p, L.depth, L.tolerance > 0);
  const top = Math.max(...scores.values());
  const good = [...scores].filter(([, v]) => v >= top - L.tolerance).map(([c]) => c);
  // Without tolerance the first best is the most central one; with it, any near-best will do.
  const col = L.tolerance > 0 ? good[Math.floor(Math.random() * good.length)] : good[0];
  return { col, depth, top };
}

const playerOf = (i) => (i % 2 === 0 ? starter : 3 - starter);

function drop(c, p) {
  const r = heights[c];
  cells[c * R + r] = p;
  heights[c] += 1;
  moves.push(c);
  last = [c, r];
  hint = -1;
  if (winAt(c, r, p)) {
    line = lineAt(c, r, p);
    finish(p === YOU ? 'won' : 'lost');
  } else if (moves.length === C * R) finish('draw');
  else turn = 3 - p;
  draw();
}

function play(c) {
  if (over || thinking || turn !== YOU || heights[c] >= R) return;
  drop(c, YOU);
  if (!over) cpuTurn();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    const { col, depth, top } = pick(CPU, $('level').value);
    thinking = false;
    let verdict = '';
    if (top > WIN - 100) verdict = ', and it sees a forced win';
    else if (top < -(WIN - 100)) verdict = ', and it sees you can win';
    $('depth').textContent =
      depth === 0
        ? 'The computer played on a hunch.'
        : `The computer looked ${depth} move${depth === 1 ? '' : 's'} ahead${verdict}.`;
    drop(col, CPU);
  }, 250);
}

function undo() {
  if (over || thinking || !moves.some((_, i) => playerOf(i) === YOU)) return;
  do {
    const c = moves.pop();
    heights[c] -= 1;
    cells[c * R + heights[c]] = 0;
  } while (playerOf(moves.length) !== YOU);
  turn = YOU;
  help = true;
  last = null;
  hint = -1;
  draw();
}

function showHint() {
  if (over || thinking || turn !== YOU) return;
  const { scores } = search(YOU, 8, false);
  const top = Math.max(...scores.values());
  hint = [...scores].find(([, v]) => v === top)?.[0] ?? -1;
  help = true;
  draw();
  if (hint >= 0) columns[hint].focus();
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    dash.storage.set('record', record).catch(failed);
    dash.storage.set('games', games).catch(failed);
  }, 1000);
}

function finish(result) {
  over = true;
  const level = $('level').value;
  record[level][result] += 1;
  games = [
    { at: Date.now(), level, size: `${C}×${R}`, result, moves: moves.length, help },
    ...games,
  ].slice(0, 30);
  save();
}

function roving() {
  columns.forEach((b, i) => (b.tabIndex = i === focusCol ? 0 : -1));
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

function cell(tag, text, cls = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function drawSide() {
  const level = $('level').value;
  $('record').replaceChildren(
    ...Object.keys(LEVELS).map((l) => {
      const tr = document.createElement('tr');
      if (l === level) tr.className = 'now';
      tr.append(cell('td', l), ...RESULTS.map((k) => cell('td', String(record[l][k]))));
      return tr;
    }),
  );
  const label = { won: 'Won', lost: 'Lost', draw: 'Draw' };
  $('games').replaceChildren(
    ...games.map((g) => {
      const li = document.createElement('li');
      const info = `${ago(g.at)} · ${g.level} · ${g.size} · ${g.moves} moves${g.help ? ' · helped' : ''}`;
      li.append(cell('span', label[g.result], `r ${g.result}`), cell('span', info, 'info'));
      return li;
    }),
  );
  $('no-games').hidden = games.length > 0;
}

function draw() {
  columns.forEach((button, c) => {
    const holes = [...button.children].reverse();
    holes.forEach((hole, r) => {
      const v = cells[c * R + r];
      hole.className = `hole${v ? ` p${v}` : ''}`;
      if (last && last[0] === c && last[1] === r) hole.classList.add('fresh');
      if (line.some(([x, y]) => x === c && y === r)) hole.classList.add('win');
    });
    const free = R - heights[c];
    button.classList.toggle('hint', c === hint);
    button.setAttribute('aria-disabled', String(over || thinking || turn !== YOU || free === 0));
    button.setAttribute(
      'aria-label',
      `Column ${c + 1}, ${free === 0 ? 'full' : `${free} free`}${c === hint ? ', suggested' : ''}`,
    );
  });
  let text = 'Your move';
  if (over && line.length) text = turn === YOU ? 'Four in a row. You win!' : 'The computer wins';
  else if (over) text = 'A draw: the board is full';
  else if (thinking) text = 'The computer is thinking…';
  else if (hint >= 0) text = `Hint: try column ${hint + 1}`;
  $('status').textContent = text;
  $('undo').disabled = over || thinking || !moves.some((_, i) => playerOf(i) === YOU);
  $('hint').disabled = over || thinking;
  drawSide();
}

function newGame() {
  clearTimeout(timer);
  setup($('size').value);
  const first = $('first').value;
  if (first === 'You') starter = YOU;
  else if (first === 'Computer') starter = CPU;
  else starter = lastStarter === YOU ? CPU : YOU;
  lastStarter = starter;
  turn = starter;
  moves = [];
  over = false;
  thinking = false;
  help = false;
  hint = -1;
  line = [];
  last = null;
  $('depth').textContent = 'The computer has not moved yet.';
  draw();
  if (starter === CPU) cpuTurn();
}

function options(id, list) {
  $(id).replaceChildren(
    ...list.map((v) => {
      const option = document.createElement('option');
      option.textContent = v;
      return option;
    }),
  );
  $(id).addEventListener('change', newGame);
}
options('level', Object.keys(LEVELS));
options('size', SIZES);
options('first', FIRSTS);

let armed;
$('reset').addEventListener('click', () => {
  if (!armed) {
    $('reset').textContent = 'Click again to clear';
    $('reset').classList.add('armed');
    armed = setTimeout(() => {
      armed = undefined;
      $('reset').textContent = 'Clear record';
      $('reset').classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  $('reset').textContent = 'Clear record';
  $('reset').classList.remove('armed');
  record = emptyRecord();
  games = [];
  save();
  drawSide();
});
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
$('board').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, Home: -focusCol, End: C - 1 - focusCol }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  focusCol = Math.min(C - 1, Math.max(0, focusCol + step));
  roving();
  columns[focusCol].focus();
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= C) {
    focusCol = n - 1;
    roving();
    play(n - 1);
  } else if (e.key === 'u' || e.key === 'U') undo();
  else if (e.key === 'h' || e.key === 'H') showHint();
});

function applyProps(props) {
  $('level').value = props.level in LEVELS ? props.level : 'Medium';
  $('size').value = SIZES.includes(String(props.board)) ? props.board : '7×6';
  $('first').value = FIRSTS.includes(String(props.first)) ? props.first : 'Take turns';
  newGame();
}
dash.onProps(applyProps);
applyProps(dash.props);
