// Dots and boxes on a 4×4 grid against the computer: draw a line, close a box to claim it and move
// again. The computer takes free boxes, avoids drawing the third side of a box, and otherwise gives
// away as few boxes as it can. The game in progress and your record are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const W = 4;
const H = 4;
const YOU = 1;
const CPU = 2;
const FIRSTS = ['You', 'Computer', 'Take turns'];
const NH = (H + 1) * W; // horizontal lines come first, then the vertical ones
const NE = NH + H * (W + 1);
const hLine = (r, c) => r * W + c;
const vLine = (r, c) => NH + r * (W + 1) + c;

const boxLines = [];
const lineBoxes = Array.from({ length: NE }, () => []);
for (let r = 0; r < H; r += 1)
  for (let c = 0; c < W; c += 1) {
    const b = boxLines.length;
    const lines = [hLine(r, c), hLine(r + 1, c), vLine(r, c), vLine(r, c + 1)];
    boxLines.push(lines);
    for (const e of lines) lineBoxes[e].push(b);
  }

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
const record = {
  won: count(savedRecord?.won),
  lost: count(savedRecord?.lost),
  draw: count(savedRecord?.draw),
};

let drawn = new Int8Array(NE); // 0, or the player who drew the line
let sides = new Int8Array(W * H);
let owner = new Int8Array(W * H);
let moves = [];
let starter = YOU;
let turn = YOU;
let first = 'Take turns';
let over = false;
let thinking = false;
let timer;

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

function reset() {
  drawn = new Int8Array(NE);
  sides = new Int8Array(W * H);
  owner = new Int8Array(W * H);
  moves = [];
  over = false;
}

const free = () => [...Array(NE).keys()].filter((e) => !drawn[e]);
const closes = (e) => lineBoxes[e].some((b) => sides[b] === 3);
const safe = (e) => lineBoxes[e].every((b) => sides[b] < 2);

// How many boxes the other player could then take in a row if line e were drawn now.
function givesAway(e) {
  const keep = [drawn.slice(), sides.slice(), owner.slice()];
  drawLine(e, CPU);
  let given = 0;
  for (;;) {
    const b = sides.findIndex((s) => s === 3);
    if (b < 0) break;
    given += drawLine(
      boxLines[b].find((x) => !drawn[x]),
      YOU,
    );
  }
  [drawn, sides, owner] = keep;
  return given;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function choose() {
  const open = free();
  const taking = open.filter(closes);
  if (taking.length) return pick(taking);
  const safeLines = open.filter(safe);
  if (safeLines.length) return pick(safeLines);
  let best = [];
  let fewest = Infinity;
  for (const e of open) {
    const g = givesAway(e);
    if (g < fewest) {
      fewest = g;
      best = [e];
    } else if (g === fewest) best.push(e);
  }
  return pick(best);
}

const score = (p) => owner.filter((o) => o === p).length;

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

// Plays line e for whoever's turn it is; closing a box keeps the turn.
function move(e) {
  moves.push(e);
  if (!drawLine(e, turn)) turn = 3 - turn;
  if (moves.length === NE) {
    over = true;
    const you = score(YOU);
    const cpu = score(CPU);
    record[you > cpu ? 'won' : you < cpu ? 'lost' : 'draw'] += 1;
  }
  save();
}

function cpuTurn() {
  if (over || turn !== CPU) return;
  thinking = true;
  render();
  timer = setTimeout(() => {
    move(choose());
    thinking = false;
    render();
    cpuTurn();
  }, 350);
}

function play(e) {
  if (over || thinking || turn !== YOU || drawn[e]) return;
  move(e);
  render();
  cpuTurn();
}

// The board: a grid of dots, lines and boxes, (2H + 1) rows by (2W + 1) columns.
const lineButtons = new Array(NE);
const boxCells = [];
const parts = [];
for (let R = 0; R <= 2 * H; R += 1)
  for (let C = 0; C <= 2 * W; C += 1) {
    const r = Math.floor(R / 2);
    const c = Math.floor(C / 2);
    if (R % 2 === 0 && C % 2 === 0) {
      parts.push(Object.assign(document.createElement('span'), { className: 'dot' }));
    } else if (R % 2 === 1 && C % 2 === 1) {
      const box = document.createElement('span');
      box.className = 'box';
      box.setAttribute('role', 'img');
      boxCells.push(box);
      parts.push(box);
    } else {
      const e = R % 2 === 0 ? hLine(r, c) : vLine(r, c);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = R % 2 === 0 ? 'line h' : 'line v';
      button.dataset.label =
        R % 2 === 0
          ? `Line above row ${r + 1}, column ${c + 1}`
          : `Line left of row ${r + 1}, column ${c + 1}`;
      if (R === 2 * H) button.dataset.label = `Line below row ${H}, column ${c + 1}`;
      if (C === 2 * W) button.dataset.label = `Line right of row ${r + 1}, column ${W}`;
      button.addEventListener('click', () => play(e));
      lineButtons[e] = button;
      parts.push(button);
    }
  }
const grid = $('grid');
grid.style.setProperty('--w', String(W));
grid.style.setProperty('--h', String(H));
grid.replaceChildren(...parts);

function render() {
  const last = moves.length ? moves[moves.length - 1] : -1;
  const locked = over || thinking || turn !== YOU;
  lineButtons.forEach((button, e) => {
    const by = drawn[e];
    button.className = `${button.className.split(' ').slice(0, 2).join(' ')}${by ? ` p${by}` : ''}${e === last ? ' last' : ''}`;
    button.tabIndex = by ? -1 : 0;
    button.setAttribute('aria-disabled', String(locked || by !== 0));
    const state = by === YOU ? ', drawn by you' : by === CPU ? ', drawn by the computer' : '';
    button.setAttribute('aria-label', `${button.dataset.label}${state}`);
  });
  boxCells.forEach((box, b) => {
    box.className = `box${owner[b] ? ` p${owner[b]}` : ''}`;
    box.textContent = owner[b] === YOU ? 'Y' : owner[b] === CPU ? 'C' : '';
    const whose = owner[b] === YOU ? 'yours' : owner[b] === CPU ? "the computer's" : 'open';
    box.setAttribute('aria-label', `Box ${Math.floor(b / W) + 1}, ${(b % W) + 1}: ${whose}`);
  });
  const you = score(YOU);
  const cpu = score(CPU);
  let text = 'Your move: draw a line';
  if (over)
    text =
      you > cpu
        ? `You win, ${you} to ${cpu}!`
        : you < cpu
          ? `The computer wins, ${cpu} to ${you}`
          : `A draw, ${you} each`;
  else if (thinking) text = 'The computer is drawing…';
  else if (moves.length && drawn[last] === YOU && turn === YOU) text = 'Box closed. Go again';
  $('status').textContent = text;
  $('you').textContent = String(you);
  $('cpu').textContent = String(cpu);
  $('record').textContent = `Won ${record.won} · Lost ${record.lost} · Drawn ${record.draw}`;
}

function newGame() {
  clearTimeout(timer);
  thinking = false;
  const previous = starter;
  reset();
  if (first === 'You') starter = YOU;
  else if (first === 'Computer') starter = CPU;
  else starter = previous === YOU ? CPU : YOU;
  turn = starter;
  save();
  render();
  cpuTurn();
}

// A saved game is the lines in the order drawn and who started; anything odd starts afresh.
function restore(saved) {
  if (!Array.isArray(saved?.m) || (saved.s !== YOU && saved.s !== CPU)) return false;
  starter = saved.s;
  turn = starter;
  for (const e of saved.m) {
    if (!Number.isInteger(e) || e < 0 || e >= NE || drawn[e] || moves.length >= NE - 1) {
      reset();
      return false;
    }
    moves.push(e);
    if (!drawLine(e, turn)) turn = 3 - turn;
  }
  return moves.length > 0;
}

$('new').addEventListener('click', newGame);
first = FIRSTS.includes(String(dash.props.first)) ? String(dash.props.first) : 'Take turns';
if (restore(await dash.storage.get('game').catch(() => undefined))) {
  render();
  cpuTurn();
} else {
  starter = CPU; // so that taking turns starts with you
  newGame();
}
dash.onProps((props) => {
  first = FIRSTS.includes(String(props.first)) ? String(props.first) : 'Take turns';
});
