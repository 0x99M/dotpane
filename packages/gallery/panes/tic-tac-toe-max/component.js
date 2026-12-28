// Tic-tac-toe on 3 × 3 (three in a row), 4 × 4 or 5 × 5 (four in a row) against a computer that
// searches with minimax and alpha-beta pruning. Undo, hints, and a score history in dash.storage.
// Elements by id, typed loosely: each id is a known button, select or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = ['3 × 3', '4 × 4', '5 × 5'];
const LEVELS = ['Easy', 'Medium', 'Hard'];
const FIRSTS = ['Take turns', 'You', 'Computer'];
const YOU = 1;
const CPU = 2;
const WIN = 1000000;
const STOP = new Error('out of time');
const stored = await dash.storage.get('games').catch(() => undefined);
// One entry per finished game: r won/drew/lost, n board size, lv level index, at time.
let games = Array.isArray(stored)
  ? stored
      .filter(
        (g) =>
          ['w', 'd', 'l'].includes(g?.r) &&
          [3, 4, 5].includes(g.n) &&
          [0, 1, 2].includes(g.lv) &&
          Number.isFinite(g.at),
      )
      .slice(0, 300)
  : [];

let n = 3;
let k = 3;
let level = 1;
let first = 'Take turns';
let youStarted = false;
let board = [];
let moves = []; // cell indexes in play order
let lines = [];
let cellLines = [];
let cells = [];
let over = null; // { r, line } once the game ends
let thinking = false;
let hint = -1;
let focus = 0;
let timer;
let deadline = 0;

function fill(select, options) {
  select.replaceChildren(
    ...options.map((label) => {
      const o = document.createElement('option');
      o.textContent = label;
      return o;
    }),
  );
}

// Every run of k cells across, down or diagonally, and the runs through each cell.
function buildLines() {
  lines = [];
  for (let r = 0; r < n; r += 1)
    for (let c = 0; c < n; c += 1)
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
        [1, 1],
        [1, -1],
      ]) {
        const er = r + dr * (k - 1);
        const ec = c + dc * (k - 1);
        if (er < 0 || er >= n || ec < 0 || ec >= n) continue;
        lines.push(Array.from({ length: k }, (_, s) => (r + dr * s) * n + c + dc * s));
      }
  cellLines = Array.from({ length: n * n }, () => []);
  for (const line of lines) for (const i of line) cellLines[i].push(line);
}

function winLine(b, i) {
  const who = b[i];
  return cellLines[i].find((line) => line.every((j) => b[j] === who)) ?? null;
}

// Weights for a run holding 0…k−1 of one side's marks and none of the other's.
const weight = (count) => (count === 0 ? 0 : 8 ** (count - 1));

function evaluate(b, me) {
  let s = 0;
  for (const line of lines) {
    let mine = 0;
    let theirs = 0;
    for (const i of line) {
      if (b[i] === me) mine += 1;
      else if (b[i] !== 0) theirs += 1;
    }
    if (mine && theirs) continue;
    s += weight(mine) - Math.round(weight(theirs) * 1.25);
  }
  return s;
}

// Candidate squares, most promising first. On bigger boards only squares next to a mark count.
function candidates(b, me) {
  const empty = [];
  const any = b.some((v) => v !== 0);
  for (let i = 0; i < b.length; i += 1) {
    if (b[i] !== 0) continue;
    if (n > 3 && any) {
      const r = Math.floor(i / n);
      const c = i % n;
      let near = false;
      for (let dr = -1; dr <= 1 && !near; dr += 1)
        for (let dc = -1; dc <= 1 && !near; dc += 1) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < n && cc >= 0 && cc < n && b[rr * n + cc] !== 0) near = true;
        }
      if (!near) continue;
    }
    let score = 0;
    for (const line of cellLines[i]) {
      let mine = 0;
      let theirs = 0;
      for (const j of line) {
        if (b[j] === me) mine += 1;
        else if (b[j] !== 0) theirs += 1;
      }
      if (!theirs) score += mine === k - 1 ? 1e6 : weight(mine + 1);
      if (!mine) score += theirs === k - 1 ? 1e5 : weight(theirs + 1);
    }
    empty.push([i, score]);
  }
  if (!any && n > 3) return [Math.floor((n * n) / 2)];
  return empty.sort((a, z) => z[1] - a[1]).map(([i]) => i);
}

function negamax(b, depth, alpha, beta, me, ply) {
  if (performance.now() > deadline) throw STOP;
  if (depth === 0) return evaluate(b, me); // a full board scores 0 here: every run is blocked
  const list = candidates(b, me);
  if (list.length === 0) return 0;
  let best = -Infinity;
  for (const i of list) {
    b[i] = me;
    const score = winLine(b, i)
      ? WIN - ply
      : -negamax(b, depth - 1, -beta, -alpha, 3 - me, ply + 1);
    b[i] = 0;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

// Iterative deepening: search one ply deeper each round until maxDepth or the time runs out,
// keeping the best moves of the last finished round. Equal best moves are picked at random.
function bestMove(me, maxDepth, ms) {
  const b = board.slice();
  deadline = performance.now() + ms;
  let order = candidates(b, me);
  let choice = order;
  const empties = b.filter((v) => v === 0).length;
  for (let depth = 1; depth <= Math.min(maxDepth, empties); depth += 1) {
    try {
      let best = -Infinity;
      const scored = [];
      for (const i of order) {
        b[i] = me;
        const score = winLine(b, i)
          ? WIN
          : -negamax(b, depth - 1, -Infinity, -(best - 1), 3 - me, 1);
        b[i] = 0;
        scored.push([i, score]);
        if (score > best) best = score;
      }
      scored.sort((a, z) => z[1] - a[1]);
      order = scored.map(([i]) => i);
      choice = scored.filter(([, s]) => s === best).map(([i]) => i);
      if (Math.abs(best) > WIN / 2) break; // a forced result is known
    } catch (err) {
      if (err !== STOP) throw err;
      break;
    }
  }
  return choice[Math.floor(Math.random() * choice.length)];
}

function computerMove() {
  const free = board.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  const random = () => free[Math.floor(Math.random() * free.length)];
  // Easy looks one move ahead half the time and plays at random otherwise.
  if (level === 0) return Math.random() < 0.5 ? bestMove(CPU, 1, 50) : random();
  if (level === 1) return Math.random() < 0.15 ? random() : bestMove(CPU, 2, 80);
  return bestMove(CPU, 12, n === 3 ? 400 : 200);
}

function label(i) {
  const v = board[i];
  const what = v === YOU ? 'your cross' : v === CPU ? "the computer's ring" : 'empty';
  return `Row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}, ${what}`;
}

function buildBoard() {
  $('board').style.setProperty('--n', String(n));
  cells = Array.from({ length: n * n }, (_, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cell';
    b.setAttribute('role', 'gridcell');
    b.addEventListener('click', () => play(i));
    b.addEventListener('focus', () => setFocus(i, false));
    return b;
  });
  const rows = [];
  for (let r = 0; r < n; r += 1) {
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('role', 'row');
    row.append(...cells.slice(r * n, r * n + n));
    rows.push(row);
  }
  $('board').replaceChildren(...rows);
  $('board').setAttribute('aria-label', `${n} × ${n} board, ${k} in a row wins`);
  setFocus(Math.floor((n * n) / 2), false);
}

function setFocus(i, move) {
  focus = i;
  cells.forEach((c, j) => (c.tabIndex = j === i ? 0 : -1));
  if (move) cells[i].focus();
}

function draw() {
  const last = moves[moves.length - 1];
  board.forEach((v, i) => {
    const cell = cells[i];
    cell.textContent = v === YOU ? '✕' : v === CPU ? '◯' : '';
    let cls = 'cell';
    if (v) cls += v === YOU ? ' x' : ' o';
    if (over?.line?.includes(i)) cls += ' win';
    else if (i === hint) cls += ' hint';
    else if (i === last && v === CPU && !over) cls += ' last';
    cell.className = cls;
    cell.setAttribute('aria-disabled', String(Boolean(over || thinking || v)));
    cell.setAttribute('aria-label', label(i));
  });
  $('undo').disabled = Boolean(over) || thinking || !moves.some((i) => board[i] === YOU);
  $('hint').disabled = Boolean(over) || thinking;
}

function record(r) {
  games = [{ r, n, lv: level, at: Date.now() }, ...games].slice(0, 300);
  dash.storage.set('games', games).catch((err) => dash.log('not saved:', err.code ?? err));
  drawStats();
}

// After a move at i: end the game on a win or a full board. Returns true when it ended.
function settle(i) {
  const line = winLine(board, i);
  if (line || board.every(Boolean)) {
    const r = !line ? 'd' : board[i] === YOU ? 'w' : 'l';
    over = { r, line };
    $('status').textContent =
      r === 'w' ? 'You win!' : r === 'l' ? 'The computer wins.' : 'A draw. Nobody wins.';
    record(r);
    draw();
    return true;
  }
  return false;
}

function computerTurn() {
  thinking = true;
  hint = -1;
  $('status').textContent = 'The computer is thinking…';
  draw();
  timer = setTimeout(() => {
    const i = computerMove();
    board[i] = CPU;
    moves.push(i);
    thinking = false;
    if (!settle(i)) {
      $('status').textContent = 'Your turn.';
      draw();
    }
  }, 250);
}

function play(i) {
  if (over || thinking || board[i] !== 0) return;
  board[i] = YOU;
  moves.push(i);
  hint = -1;
  if (!settle(i)) computerTurn();
}

function newGame() {
  clearTimeout(timer);
  board = new Array(n * n).fill(0);
  moves = [];
  over = null;
  thinking = false;
  hint = -1;
  youStarted = first === 'You' ? true : first === 'Computer' ? false : !youStarted;
  if (youStarted) {
    $('status').textContent = `Your turn. You are ✕; ${k} in a row wins.`;
    draw();
  } else computerTurn();
}

function setup() {
  n = SIZES.indexOf($('size').value) + 3;
  k = n === 3 ? 3 : 4;
  level = LEVELS.indexOf($('level').value);
  first = $('first').value;
  buildLines();
  buildBoard();
  youStarted = false;
  newGame();
  drawStats();
}

function undo() {
  if (over || thinking) return;
  // Take back the computer's reply (if any) and your last move.
  while (moves.length) {
    const i = moves.pop();
    const who = board[i];
    board[i] = 0;
    if (who === YOU) break;
  }
  hint = -1;
  $('status').textContent = 'Move taken back. Your turn.';
  draw();
}

function showHint() {
  if (over || thinking) return;
  hint = bestMove(YOU, 12, 200);
  $('status').textContent = `Try row ${Math.floor(hint / n) + 1}, column ${(hint % n) + 1}.`;
  draw();
}

function drawStats() {
  const ns = 'http://www.w3.org/2000/svg';
  const nodes = [];
  const add = (tag, attrs, text) => {
    const el = document.createElementNS(ns, tag);
    for (const [a, v] of Object.entries(attrs)) el.setAttribute(a, String(v));
    if (text !== undefined) el.textContent = text;
    nodes.push(el);
  };
  const summary = [];
  LEVELS.forEach((name, lv) => {
    const these = games.filter((g) => g.n === n && g.lv === lv);
    const t = { w: 0, d: 0, l: 0 };
    for (const g of these) t[g.r] += 1;
    const total = these.length;
    const y = lv * 22 + 2;
    add('text', { x: 0, y: y + 12 }, name);
    add('rect', { x: 54, y, width: 110, height: 16, rx: 3, class: 'empty' });
    let x = 54;
    for (const r of ['w', 'd', 'l']) {
      if (!t[r]) continue;
      const w = (t[r] / total) * 110;
      add('rect', { x: x.toFixed(1), y, width: w.toFixed(1), height: 16, class: r });
      x += w;
    }
    add('text', { x: 170, y: y + 12 }, total ? `${t.w}–${t.d}–${t.l}` : '–');
    summary.push(`${name}: ${t.w} won, ${t.d} drawn, ${t.l} lost`);
  });
  $('chart').replaceChildren(...nodes);
  $('chart').setAttribute('aria-label', `Score on ${n} × ${n}. ${summary.join('; ')}`);
  $('stats-title').textContent = `Score on ${n} × ${n}`;
  const words = { w: 'Won', d: 'Drawn', l: 'Lost' };
  $('recent').replaceChildren(
    ...games.slice(0, 24).map((g) => {
      const span = document.createElement('span');
      span.className = g.r;
      span.textContent = words[g.r][0];
      span.title = `${words[g.r]} · ${g.n} × ${g.n} · ${LEVELS[g.lv]}`;
      return span;
    }),
  );
  $('recent').setAttribute(
    'aria-label',
    `Last games, newest first: ${games
      .slice(0, 24)
      .map((g) => words[g.r].toLowerCase())
      .join(', ')}`,
  );
  $('none').hidden = games.length > 0;
  $('reset').hidden = games.length === 0;
}

let armed;
$('reset').addEventListener('click', () => {
  if (!armed) {
    $('reset').textContent = 'Click again to clear every score';
    $('reset').classList.add('armed');
    armed = setTimeout(() => {
      armed = undefined;
      $('reset').textContent = 'Reset scores';
      $('reset').classList.remove('armed');
    }, 4000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  $('reset').textContent = 'Reset scores';
  $('reset').classList.remove('armed');
  games = [];
  dash.storage.set('games', games).catch((err) => dash.log('not saved:', err.code ?? err));
  drawStats();
});

$('board').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -n, ArrowDown: n }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const next = focus + step;
  const ok = Math.abs(step) === n || Math.floor(next / n) === Math.floor(focus / n);
  if (next >= 0 && next < n * n && ok) setFocus(next, true);
});
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
for (const id of ['size', 'level', 'first']) $(id).addEventListener('change', setup);
fill($('size'), SIZES);
fill($('level'), LEVELS);
fill($('first'), FIRSTS);

function applyProps(props) {
  const pickOf = (list, v, d) => (list.includes(v) ? v : d);
  $('size').value = pickOf(SIZES, props.size, '3 × 3');
  $('level').value = pickOf(LEVELS, props.level, 'Medium');
  $('first').value = pickOf(FIRSTS, props.first, 'Take turns');
  setup();
}
dash.onProps(applyProps);
applyProps(dash.props);
