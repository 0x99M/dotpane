// Dots and boxes from 3×3 to 7×7, for two players on one screen or against a computer with three
// levels. Hard plays the endgame by chains and loops: it works out whether keeping control is worth
// two (or four) boxes and double-deals when it is. Undo, hints, record and score history in storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const P1 = 1;
const P2 = 2;
const SIZES = ['3×3', '4×4', '5×5', '6×6', '7×7'];
const MODES = ['Against the computer', 'Two players'];
const LEVELS = ['Easy', 'Medium', 'Hard'];
const FIRSTS = ['You', 'Computer', 'Take turns'];
const RESULTS = ['won', 'lost', 'draw'];

// The record and the recent games, checked field by field: storage is only what was written.
const emptyRecord = () => Object.fromEntries(LEVELS.map((l) => [l, { won: 0, lost: 0, draw: 0 }]));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of LEVELS) for (const k of RESULTS) record[l][k] = count(savedRecord?.[l]?.[k]);
const savedGames = await dash.storage.get('games').catch(() => undefined);
let games = (Array.isArray(savedGames) ? savedGames : [])
  .filter(
    (g) =>
      Number.isFinite(g?.at) &&
      MODES.includes(g.mode) &&
      LEVELS.includes(g.level) &&
      SIZES.includes(g.size) &&
      Number.isInteger(g.a) &&
      Number.isInteger(g.b),
  )
  .slice(0, 30);

// The board: horizontal lines first, then vertical ones; each box knows its four lines.
let W = 5;
let H = 5;
let NH = 0;
let NE = 0;
let boxLines = [];
let lineBoxes = [];
let drawn = new Int8Array(0);
let sides = new Int8Array(0);
let owner = new Int8Array(0);

function setup(size) {
  [W, H] = size.split('×').map(Number);
  NH = (H + 1) * W;
  NE = NH + H * (W + 1);
  boxLines = [];
  lineBoxes = Array.from({ length: NE }, () => []);
  for (let r = 0; r < H; r += 1)
    for (let c = 0; c < W; c += 1) {
      const b = boxLines.length;
      const lines = [r * W + c, (r + 1) * W + c, NH + r * (W + 1) + c, NH + r * (W + 1) + c + 1];
      boxLines.push(lines);
      for (const e of lines) lineBoxes[e].push(b);
    }
  clearBoard();
}

function clearBoard() {
  drawn = new Int8Array(NE);
  sides = new Int8Array(W * H);
  owner = new Int8Array(W * H);
}

// Draws line e for player p and returns how many boxes it closed.
function drawLine(e, p) {
  drawn[e] = p;
  let closed = 0;
  for (const b of lineBoxes[e]) {
    sides[b] += 1;
    if (sides[b] === 4) {
      owner[b] = p;
      closed += 1;
    }
  }
  return closed;
}

const free = () => [...Array(NE).keys()].filter((e) => !drawn[e]);
const closes = (e) => lineBoxes[e].some((b) => sides[b] === 3);
const safe = (e) => lineBoxes[e].every((b) => sides[b] < 2);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const lastLine = (b) => boxLines[b].find((e) => !drawn[e]);

// How many boxes the other player could take in a row if line e were drawn now.
function givesAway(e) {
  const keep = [drawn.slice(), sides.slice(), owner.slice()];
  drawLine(e, P2);
  let given = 0;
  for (;;) {
    const b = sides.findIndex((s) => s === 3);
    if (b < 0) break;
    given += drawLine(lastLine(b), P1);
  }
  [drawn, sides, owner] = keep;
  return given;
}

function fewestGiven(lines) {
  let best = [];
  let fewest = Infinity;
  for (const e of lines) {
    const g = givesAway(e);
    if (g < fewest) {
      fewest = g;
      best = [e];
    } else if (g === fewest) best.push(e);
  }
  return pick(best);
}

// Open boxes joined through undrawn lines: chains, loops (every box has two open lines, none on
// the edge of the board) and the boxes ready to be closed in each.
function components() {
  const seen = new Uint8Array(W * H);
  const out = [];
  for (let s = 0; s < W * H; s += 1) {
    if (owner[s] || seen[s]) continue;
    const boxes = [];
    const stack = [s];
    seen[s] = 1;
    let loop = true;
    while (stack.length) {
      const b = stack.pop();
      boxes.push(b);
      let open = 0;
      for (const e of boxLines[b]) {
        if (drawn[e]) continue;
        open += 1;
        const other = lineBoxes[e].find((x) => x !== b);
        if (other === undefined) loop = false;
        else if (!seen[other]) {
          seen[other] = 1;
          stack.push(other);
        }
      }
      if (open !== 2) loop = false;
    }
    const ready = boxes.filter((b) => sides[b] === 3);
    out.push({ boxes, size: boxes.length, loop: loop && boxes.length >= 4, ready });
  }
  return out;
}

// Net boxes for the player who must open one of these chains and loops, if both play well: the
// other side either takes everything and must open the next, or declines the last two (four in a
// loop) to keep control.
const memo = new Map();
function control(list) {
  if (!list.length) return 0;
  const key = list
    .map((c) => (c.loop ? 'l' : 'c') + c.size)
    .sort()
    .join();
  if (memo.has(key)) return memo.get(key);
  let best = -Infinity;
  list.forEach((c, i) => {
    const rest = list.filter((_, j) => j !== i);
    best = Math.max(best, -reply(c, control(rest)));
  });
  memo.set(key, best);
  return best;
}
function reply(c, rest) {
  let take = c.size + rest;
  if (c.loop) take = Math.max(take, c.size - 8 - rest);
  else if (c.size >= 3) take = Math.max(take, c.size - 4 - rest);
  return take;
}

function hardChoose() {
  const open = free();
  const taking = open.filter(closes);
  const safeLines = open.filter(safe);
  if (taking.length && safeLines.length) return pick(taking);
  if (!taking.length) return safeLines.length ? pick(safeLines) : openChain();
  // Taking boxes with no safe line left: take them all, or double-deal the last two (or four).
  const comps = components();
  const opened = comps.filter((c) => c.ready.length).sort((a, b) => a.size - b.size);
  const cur = opened[0];
  const capture = lastLine(cur.ready[0]);
  const rest = comps.filter((c) => !c.ready.length);
  if (opened.length > 1 || !rest.length) return capture;
  const r = control(rest);
  const keep = cur.ready.length === 2 ? 4 : 2;
  const k = cur.size;
  if (k !== keep || k - 2 * keep - r <= k + r) return capture;
  const x = cur.ready[0];
  const y = lineBoxes[capture].find((b) => b !== x);
  if (y === undefined || !cur.boxes.includes(y)) return capture;
  const beyond = boxLines[y].filter((e) => !drawn[e] && e !== capture);
  if (beyond.length !== 1) return capture;
  if (keep === 2) return beyond[0];
  // An opened loop of four: cut it into two pairs.
  const z = lineBoxes[beyond[0]].find((b) => b !== y);
  return z !== undefined && cur.boxes.includes(z) && !cur.ready.includes(z) ? beyond[0] : capture;
}

// No safe line: open the chain or loop that costs least, giving a pair away whole when it can.
function openChain() {
  const comps = components();
  let best = comps[0];
  let top = -Infinity;
  comps.forEach((c, i) => {
    const v = -reply(c, control(comps.filter((_, j) => j !== i)));
    if (v > top || (v === top && c.size < best.size)) {
      top = v;
      best = c;
    }
  });
  const lines = [...new Set(best.boxes.flatMap((b) => boxLines[b].filter((e) => !drawn[e])))];
  if (!best.loop && best.size === 2) {
    const middle = lines.find((e) => lineBoxes[e].length === 2);
    if (middle !== undefined) return middle;
  }
  return fewestGiven(lines);
}

function choose(level) {
  const open = free();
  const taking = open.filter(closes);
  if (level === 'Hard') return hardChoose();
  if (level === 'Easy') {
    if (taking.length && Math.random() < 0.6) return pick(taking);
    const safeLines = open.filter(safe);
    return pick(safeLines.length && Math.random() < 0.8 ? safeLines : open);
  }
  if (taking.length) return pick(taking);
  const safeLines = open.filter(safe);
  return safeLines.length ? pick(safeLines) : fewestGiven(open);
}

// Game state.
let size = '5×5';
let mode = MODES[0];
let level = 'Medium';
let moves = [];
let by = [];
let starter = P1;
let lastStarter = P2;
let turn = P1;
let over = false;
let thinking = false;
let help = false;
let hint = -1;
let timer;
let lineButtons = [];
let boxCells = [];

const vsCpu = () => mode === MODES[0];
const who = (p) => (vsCpu() ? (p === P1 ? 'You' : 'Computer') : `Player ${p}`);
const score = (p) => owner.filter((o) => o === p).length;

function replay(list) {
  clearBoard();
  moves = [];
  by = [];
  turn = starter;
  for (const e of list) {
    moves.push(e);
    by.push(turn);
    if (!drawLine(e, turn)) turn = 3 - turn;
  }
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    const game =
      over || !moves.length ? null : { size, mode, level, m: moves, s: starter, h: help };
    (game ? dash.storage.set('game', game) : dash.storage.remove('game')).catch(failed);
    dash.storage.set('record', record).catch(failed);
    dash.storage.set('games', games).catch(failed);
  }, 800);
}

function play(e) {
  moves.push(e);
  by.push(turn);
  hint = -1;
  if (!drawLine(e, turn)) turn = 3 - turn;
  if (moves.length === NE) {
    over = true;
    const a = score(P1);
    const b = score(P2);
    if (vsCpu()) record[level][a > b ? 'won' : a < b ? 'lost' : 'draw'] += 1;
    games = [{ at: Date.now(), mode, level, size, a, b, help }, ...games].slice(0, 30);
  }
  save();
}

function cpuTurn() {
  if (over || !vsCpu() || turn !== P2) return;
  thinking = true;
  draw();
  timer = setTimeout(() => {
    play(choose(level));
    thinking = false;
    draw();
    cpuTurn();
  }, 320);
}

function click(e) {
  if (over || thinking || drawn[e] || (vsCpu() && turn !== P1)) return;
  play(e);
  draw();
  cpuTurn();
}

function undo() {
  if (thinking || over || !moves.length) return;
  let keep = moves.length - 1;
  if (vsCpu()) {
    while (keep >= 0 && by[keep] !== P1) keep -= 1;
    if (keep < 0) return;
  }
  replay(moves.slice(0, keep));
  help = true;
  hint = -1;
  save();
  draw();
}

function showHint() {
  if (over || thinking || (vsCpu() && turn !== P1)) return;
  hint = hardChoose();
  help = true;
  draw();
  lineButtons[hint]?.focus();
}

function buildBoard() {
  const parts = [];
  lineButtons = new Array(NE);
  boxCells = [];
  for (let R = 0; R <= 2 * H; R += 1)
    for (let C = 0; C <= 2 * W; C += 1) {
      const r = Math.floor(R / 2);
      const c = Math.floor(C / 2);
      if (R % 2 === 0 && C % 2 === 0) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        parts.push(dot);
      } else if (R % 2 === 1 && C % 2 === 1) {
        const box = document.createElement('span');
        box.className = 'box';
        box.setAttribute('role', 'img');
        boxCells.push(box);
        parts.push(box);
      } else {
        const across = R % 2 === 0;
        const e = across ? r * W + c : NH + r * (W + 1) + c;
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.kind = across ? 'line h' : 'line v';
        button.dataset.label = across
          ? r < H
            ? `Top of box ${r + 1}, ${c + 1}`
            : `Bottom of box ${H}, ${c + 1}`
          : c < W
            ? `Left of box ${r + 1}, ${c + 1}`
            : `Right of box ${r + 1}, ${W}`;
        button.addEventListener('click', () => click(e));
        lineButtons[e] = button;
        parts.push(button);
      }
    }
  const grid = $('grid');
  grid.style.setProperty('--w', String(W));
  grid.style.setProperty('--h', String(H));
  grid.setAttribute('aria-label', `Dots, ${W} by ${H} boxes`);
  grid.replaceChildren(...parts);
}

function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

// Bars of the box margin (player 1 or you, minus the other side) of the last 20 games.
function drawChart() {
  const recent = games.slice(0, 20).reverse();
  const peak = Math.max(1, ...recent.map((g) => Math.abs(g.a - g.b)));
  $('bars').replaceChildren(
    ...recent.map((g, i) => {
      const m = g.a - g.b;
      const h = Math.max(1, (Math.abs(m) / peak) * 18);
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      const attrs = { x: i * 10 + 1, y: m >= 0 ? 20 - h : 20, width: 8, height: h };
      for (const [k, v] of Object.entries(attrs)) rect.setAttribute(k, String(v));
      rect.setAttribute('class', m > 0 ? 'up' : m < 0 ? 'down' : 'even');
      return rect;
    }),
  );
  const wins = recent.filter((g) => g.a > g.b).length;
  $('chart').setAttribute(
    'aria-label',
    recent.length ? `Last ${recent.length} games, ${wins} won by you or player 1` : 'No games yet',
  );
}

function drawSide() {
  $('record').replaceChildren(
    ...LEVELS.map((l) => {
      const tr = document.createElement('tr');
      if (vsCpu() && l === level) tr.className = 'now';
      tr.append(el('td', l), ...RESULTS.map((k) => el('td', String(record[l][k]))));
      return tr;
    }),
  );
  $('games').replaceChildren(
    ...games.map((g) => {
      const li = document.createElement('li');
      const cpu = g.mode === MODES[0];
      const result = g.a > g.b ? 'won' : g.a < g.b ? 'lost' : 'draw';
      const label = cpu
        ? { won: 'Won', lost: 'Lost', draw: 'Draw' }[result]
        : { won: 'P1', lost: 'P2', draw: 'Draw' }[result];
      const info = `${g.a}–${g.b} · ${cpu ? g.level : '2 players'} · ${g.size} · ${ago(g.at)}${g.help ? ' · helped' : ''}`;
      li.append(el('span', label, `r ${cpu ? result : 'two'}`), el('span', info, 'info'));
      return li;
    }),
  );
  $('no-games').hidden = games.length > 0;
  drawChart();
}

function draw() {
  const last = moves.length ? moves[moves.length - 1] : -1;
  const locked = over || thinking || (vsCpu() && turn !== P1);
  lineButtons.forEach((button, e) => {
    const p = drawn[e];
    button.className = `${button.dataset.kind}${p ? ` p${p}` : ''}${e === last ? ' last' : ''}${e === hint ? ' hint' : ''}`;
    button.tabIndex = p ? -1 : 0;
    button.setAttribute('aria-disabled', String(locked || p !== 0));
    const state = p ? `, drawn by ${who(p).toLowerCase()}` : e === hint ? ', suggested' : '';
    button.setAttribute('aria-label', `${button.dataset.label}${state}`);
  });
  boxCells.forEach((box, b) => {
    const p = owner[b];
    box.className = `box${p ? ` p${p}` : ''}`;
    box.textContent = p ? (vsCpu() ? (p === P1 ? 'Y' : 'C') : String(p)) : '';
    box.setAttribute(
      'aria-label',
      `Box ${Math.floor(b / W) + 1}, ${(b % W) + 1}: ${p ? who(p) : 'open'}`,
    );
  });
  const a = score(P1);
  const b = score(P2);
  $('name1').textContent = who(P1);
  $('name2').textContent = who(P2);
  $('score1').textContent = String(a);
  $('score2').textContent = String(b);
  $('left').textContent = `${W * H - a - b} boxes left`;
  let text;
  if (over)
    text =
      a === b
        ? `A draw, ${a} each`
        : vsCpu()
          ? a > b
            ? `You win, ${a} to ${b}!`
            : `The computer wins, ${b} to ${a}`
          : `Player ${a > b ? 1 : 2} wins, ${Math.max(a, b)} to ${Math.min(a, b)}`;
  else if (thinking) text = 'The computer is drawing…';
  else if (hint >= 0) text = `Hint: ${lineButtons[hint].dataset.label.toLowerCase()}`;
  else {
    const again = moves.length > 0 && by[by.length - 1] === turn;
    const name = vsCpu() ? 'Your' : `Player ${turn}'s`;
    text = again ? `Box closed. ${name} move again` : `${name} move`;
  }
  $('status').textContent = text;
  $('undo').disabled = over || thinking || (vsCpu() ? !by.includes(P1) : !moves.length);
  $('hint').disabled = locked;
  $('level').disabled = !vsCpu();
  drawSide();
}

function newGame() {
  clearTimeout(timer);
  size = $('size').value;
  mode = $('mode').value;
  level = $('level').value;
  setup(size);
  buildBoard();
  const first = $('first').value;
  if (first === 'You') starter = P1;
  else if (first === 'Computer') starter = P2;
  else starter = lastStarter === P1 ? P2 : P1;
  lastStarter = starter;
  replay([]);
  over = false;
  thinking = false;
  help = false;
  hint = -1;
  save();
  draw();
  cpuTurn();
}

// A saved game names its settings and the lines drawn; anything odd starts afresh.
function resume(saved) {
  if (
    !saved ||
    !SIZES.includes(saved.size) ||
    !MODES.includes(saved.mode) ||
    !LEVELS.includes(saved.level) ||
    (saved.s !== P1 && saved.s !== P2) ||
    !Array.isArray(saved.m) ||
    !saved.m.length
  )
    return false;
  setup(saved.size);
  const seen = new Set();
  for (const e of saved.m) {
    if (!Number.isInteger(e) || e < 0 || e >= NE || seen.has(e)) return false;
    seen.add(e);
  }
  if (seen.size >= NE) return false;
  size = saved.size;
  mode = saved.mode;
  level = saved.level;
  starter = saved.s;
  lastStarter = starter;
  help = saved.h === true;
  $('size').value = size;
  $('mode').value = mode;
  $('level').value = level;
  buildBoard();
  replay(saved.m);
  draw();
  cpuTurn();
  return true;
}

function options(id, list) {
  $(id).replaceChildren(...list.map((v) => el('option', v)));
  $(id).addEventListener('change', newGame);
}
options('size', SIZES);
options('mode', MODES);
options('level', LEVELS);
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
  games = [];
  save();
  drawSide();
});
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  if (e.key === 'u' || e.key === 'U') undo();
  else if (e.key === 'h' || e.key === 'H') showHint();
});

function applyProps(props) {
  $('size').value = SIZES.includes(String(props.board)) ? props.board : '5×5';
  $('mode').value = MODES.includes(String(props.mode)) ? props.mode : MODES[0];
  $('level').value = LEVELS.includes(String(props.level)) ? props.level : 'Medium';
  $('first').value = FIRSTS.includes(String(props.first)) ? props.first : 'Take turns';
}

applyProps(dash.props);
if (!resume(await dash.storage.get('game').catch(() => undefined))) newGame();
dash.onProps((props) => {
  applyProps(props);
  newGame();
});
