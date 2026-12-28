// The sowing game of six pits a side and two stores, against a computer that looks three moves
// ahead. Last seed in your store moves again; in an empty pit of yours it captures the pit
// opposite. The record and the game in progress are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 0;
const CPU = 1;
const STORE = [6, 13];
const SEEDS = 4;
const DEPTH = 3;

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const stored = /** @type {any} */ (await dash.storage.get('score').catch(() => undefined));
const score = { you: count(stored?.you), cpu: count(stored?.cpu), draws: count(stored?.draws) };

// pits[0..5] your row left to right, pits[6] your store, pits[7..12] the computer's row
// (drawn right to left along the top), pits[13] its store. Seeds travel up the indices.
let pits = [];
/** @type {number} */
let turn = YOU;
let starter = YOU;
let over = false;
let thinking = false;
let from = -1;
let last = -1;
let note = '';
let timer;

const cpuToMove = () => !over && turn === CPU;
const own = (i, who) => (who === YOU ? i >= 0 && i <= 5 : i >= 7 && i <= 12);
const sideSum = (p, who) =>
  p.slice(who === YOU ? 0 : 7, who === YOU ? 6 : 13).reduce((a, b) => a + b, 0);
const legal = (p, who) =>
  [0, 1, 2, 3, 4, 5].map((k) => k + (who === YOU ? 0 : 7)).filter((i) => p[i] > 0);

// Sows pit i in place for `who`. Returns where the last seed fell, the capture and the end.
function sow(p, i, who) {
  const skip = STORE[1 - who];
  let n = p[i];
  let k = i;
  p[i] = 0;
  while (n > 0) {
    k = (k + 1) % 14;
    if (k === skip) continue;
    p[k] += 1;
    n -= 1;
  }
  let captured = 0;
  if (own(k, who) && p[k] === 1 && p[12 - k] > 0) {
    captured = p[12 - k] + 1;
    p[STORE[who]] += captured;
    p[k] = 0;
    p[12 - k] = 0;
  }
  let ended = false;
  if (sideSum(p, YOU) === 0 || sideSum(p, CPU) === 0) {
    ended = true;
    for (const side of [YOU, CPU])
      for (let j = 0; j < 6; j += 1) {
        const idx = j + (side === YOU ? 0 : 7);
        p[STORE[side]] += p[idx];
        p[idx] = 0;
      }
  }
  return { last: k, captured, extra: k === STORE[who] && !ended, ended };
}

// Minimax from the computer's side: store difference, a sure result counts most.
function value(p, who, depth) {
  const diff = p[13] - p[6];
  if (depth === 0) return diff;
  const moves = legal(p, who);
  if (moves.length === 0) return diff;
  let best = who === CPU ? -Infinity : Infinity;
  for (const m of moves) {
    const q = p.slice();
    const r = sow(q, m, who);
    let v;
    if (r.ended) v = (q[13] - q[6]) * 100;
    else v = value(q, r.extra ? who : 1 - who, depth - 1);
    best = who === CPU ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}

function choose() {
  let best = -1;
  let bestScore = -Infinity;
  for (const m of legal(pits, CPU)) {
    const q = pits.slice();
    const r = sow(q, m, CPU);
    const v = r.ended
      ? (q[13] - q[6]) * 100
      : value(q, r.extra ? CPU : YOU, DEPTH - 1) + Math.random() * 0.5;
    if (v > bestScore) {
      bestScore = v;
      best = m;
    }
  }
  return best;
}

// The board: the computer's store on the left, its pits along the top, yours along the bottom.
const cellsEl = [];
function build() {
  const board = $('board');
  const items = [];
  for (let i = 0; i < 14; i += 1) {
    const isStore = i === 6 || i === 13;
    const mine = i <= 6;
    const el = document.createElement(!isStore && mine ? 'button' : 'div');
    if (el instanceof HTMLButtonElement) {
      el.type = 'button';
      el.addEventListener('click', () => play(i));
    }
    el.className = isStore
      ? `store ${mine ? 'you' : 'cpu'}`
      : `pit ${mine ? 'you-side' : 'cpu-side'}`;
    const seeds = document.createElement('span');
    seeds.className = 'seeds';
    const n = document.createElement('span');
    n.className = 'n';
    el.append(seeds, n);
    if (i === 13) el.style.gridColumn = '1';
    else if (i === 6) el.style.gridColumn = '8';
    else if (i > 6) {
      el.style.gridColumn = String(2 + (12 - i));
      el.style.gridRow = '1';
    } else {
      el.style.gridColumn = String(2 + i);
      el.style.gridRow = '2';
    }
    cellsEl.push(el);
    items.push(el);
  }
  board.replaceChildren(...items);
}

function draw() {
  pits.forEach((v, i) => {
    const el = cellsEl[i];
    const seeds = /** @type {HTMLElement} */ (el.firstChild);
    const shown = Math.min(v, i === 6 || i === 13 ? 24 : 12);
    if (seeds.childElementCount !== shown)
      seeds.replaceChildren(
        ...Array.from({ length: shown }, () => {
          const s = document.createElement('i');
          s.className = 'seed';
          return s;
        }),
      );
    /** @type {HTMLElement} */ (el.lastChild).textContent = String(v);
    el.classList.toggle('empty', v === 0);
    el.classList.toggle('last', i === last);
    el.classList.toggle('from', i === from);
    if (i === 6 || i === 13)
      el.setAttribute('aria-label', `${i === 6 ? 'Your' : 'Computer'} store: ${v}`);
    else if (i < 6) {
      el.setAttribute('aria-disabled', String(over || thinking || turn !== YOU || v === 0));
      el.setAttribute('aria-label', `Your pit ${i + 1}: ${v} seed${v === 1 ? '' : 's'}`);
    } else el.setAttribute('aria-label', `Computer pit ${13 - i}: ${v}`);
  });
  let text = note || 'Your move: pick a pit on the bottom row';
  if (over) {
    const a = pits[6];
    const b = pits[13];
    text =
      a > b
        ? `You win, ${a} to ${b}!`
        : a < b
          ? `The computer wins, ${b} to ${a}`
          : `A draw, ${a} each`;
  } else if (thinking) text = note ? `${note} · Computer's turn` : 'The computer is thinking…';
  $('status').textContent = text;
  $('s-you').textContent = String(score.you);
  $('s-cpu').textContent = String(score.cpu);
  $('s-draw').textContent = String(score.draws);
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    dash.storage.set('score', score).catch(failed);
    const done = over
      ? dash.storage.remove('game')
      : dash.storage.set('game', { pits, turn, starter });
    done.catch(failed);
  }, 600);
}

function move(i, who) {
  const r = sow(pits, i, who);
  from = i;
  last = r.last;
  const name = who === YOU ? 'You' : 'The computer';
  if (r.captured) note = `${name} captured ${r.captured}`;
  else if (r.extra) note = who === YOU ? 'Your store: go again' : 'The computer goes again';
  else note = '';
  if (r.ended) {
    over = true;
    const a = pits[6];
    const b = pits[13];
    if (a > b) score.you += 1;
    else if (b > a) score.cpu += 1;
    else score.draws += 1;
  } else turn = r.extra ? who : 1 - who;
  save();
  draw();
}

function play(i) {
  if (over || thinking || turn !== YOU || i < 0 || i > 5 || pits[i] === 0) return;
  move(i, YOU);
  if (cpuToMove()) cpuTurn();
}

function cpuTurn() {
  thinking = true;
  draw();
  timer = setTimeout(() => {
    thinking = false;
    move(choose(), CPU);
    if (cpuToMove()) cpuTurn();
  }, 650);
}

function newGame(first) {
  clearTimeout(timer);
  pits = [SEEDS, SEEDS, SEEDS, SEEDS, SEEDS, SEEDS, 0, SEEDS, SEEDS, SEEDS, SEEDS, SEEDS, SEEDS, 0];
  starter = first;
  turn = first;
  over = false;
  thinking = false;
  from = -1;
  last = -1;
  note = '';
  save();
  draw();
  if (first === CPU) cpuTurn();
}

function firstPlayer() {
  const f = dash.props.first;
  if (f === 'You') return YOU;
  if (f === 'Computer') return CPU;
  return 1 - starter;
}

// A saved game is 14 whole numbers that add up to 48, and whose turn it is.
function restore(v) {
  const p = v?.pits;
  if (!Array.isArray(p) || p.length !== 14 || !p.every((x) => Number.isInteger(x) && x >= 0))
    return false;
  if (p.reduce((a, b) => a + b, 0) !== SEEDS * 12) return false;
  if (sideSum(p, YOU) === 0 || sideSum(p, CPU) === 0) return false;
  pits = p;
  turn = v.turn === CPU ? CPU : YOU;
  starter = v.starter === CPU ? CPU : YOU;
  return true;
}

build();
$('new').addEventListener('click', () => newGame(firstPlayer()));
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= 6) play(n - 1);
});
dash.onProps(() => newGame(firstPlayer()));
if (restore(await dash.storage.get('game').catch(() => undefined))) {
  draw();
  if (turn === CPU) cpuTurn();
} else {
  starter = CPU;
  newGame(firstPlayer());
}
