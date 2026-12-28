// Sea battle against the computer on two 10 by 10 seas: five ships a side, placed at random and
// never touching. The computer hunts on a checkerboard and follows a hit until the ship sinks.
// The record and the game in progress are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const N = 10;
const FLEET = [5, 4, 3, 3, 2];
const NAMES = ['carrier', 'cruiser', 'frigate', 'corvette', 'patrol boat'];
const YOU = 0;
const CPU = 1;
const LETTERS = 'ABCDEFGHIJ';
const at = (i) => `${LETTERS[i % N]}${Math.floor(i / N) + 1}`;

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const stored = /** @type {any} */ (await dash.storage.get('score').catch(() => undefined));
const score = { won: count(stored?.won), lost: count(stored?.lost) };

/** @type {number[][][]} ships[side][k] = the cells of ship k on that side's sea. */
let ships = [[], []];
/** @type {Uint8Array[]} shots[side] = the shots fired at that side's sea. */
let shots = [new Uint8Array(N * N), new Uint8Array(N * N)];
/** @type {Int8Array[]} which ship sits on each cell, or −1. */
let owner = [new Int8Array(N * N), new Int8Array(N * N)];
let over = false;
let thinking = false;
let note = '';
let fresh = [-1, -1];
let focus = 0;
let newArmed = 0;
let timer;

function neighbours(i, diagonal) {
  const r = Math.floor(i / N);
  const c = i % N;
  const out = [];
  for (let dr = -1; dr <= 1; dr += 1)
    for (let dc = -1; dc <= 1; dc += 1) {
      if (!dr && !dc) continue;
      if (!diagonal && dr && dc) continue;
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < N && cc >= 0 && cc < N) out.push(rr * N + cc);
    }
  return out;
}

// Random ships that neither overlap nor touch, not even at a corner.
function randomFleet() {
  for (;;) {
    const taken = new Int8Array(N * N).fill(-1);
    const fleet = [];
    let ok = true;
    for (let k = 0; k < FLEET.length && ok; k += 1) {
      ok = false;
      for (let tries = 0; tries < 300 && !ok; tries += 1) {
        const down = Math.random() < 0.5;
        const r = Math.floor(Math.random() * (down ? N - FLEET[k] + 1 : N));
        const c = Math.floor(Math.random() * (down ? N : N - FLEET[k] + 1));
        const cells = Array.from(
          { length: FLEET[k] },
          (_, j) => (r + (down ? j : 0)) * N + c + (down ? 0 : j),
        );
        if (cells.some((i) => taken[i] >= 0 || neighbours(i, true).some((n) => taken[n] >= 0)))
          continue;
        for (const i of cells) taken[i] = k;
        fleet.push(cells);
        ok = true;
      }
    }
    if (ok) return fleet;
  }
}

function index(side) {
  owner[side] = new Int8Array(N * N).fill(-1);
  ships[side].forEach((cells, k) => cells.forEach((i) => (owner[side][i] = k)));
}

const sunk = (side, k) => ships[side][k].every((i) => shots[side][i]);
const allSunk = (side) => ships[side].every((_, k) => sunk(side, k));

// Water next to a sunk ship is known to be empty, since ships never touch.
function cleared(side) {
  const out = new Set();
  ships[side].forEach((cells, k) => {
    if (!sunk(side, k)) return;
    for (const i of cells) for (const n of neighbours(i, true)) if (owner[side][n] < 0) out.add(n);
  });
  return out;
}

function fire(side, i) {
  shots[side][i] = 1;
  fresh[side] = i;
  const k = owner[side][i];
  if (k < 0) return { kind: 'miss', k };
  return { kind: sunk(side, k) ? 'sunk' : 'hit', k };
}

// Follow an unfinished hit along its line; otherwise hunt on the checkerboard.
function choose() {
  const known = cleared(YOU);
  const open = (i) => !shots[YOU][i] && !known.has(i);
  const hits = [];
  for (let i = 0; i < N * N; i += 1)
    if (shots[YOU][i] && owner[YOU][i] >= 0 && !sunk(YOU, owner[YOU][i])) hits.push(i);
  if (hits.length) {
    const group = [hits[0]];
    for (let g = 0; g < group.length; g += 1)
      for (const n of neighbours(group[g], false))
        if (hits.includes(n) && !group.includes(n)) group.push(n);
    let candidates = [];
    if (group.length > 1) {
      group.sort((a, b) => a - b);
      const step = group[1] - group[0] === 1 ? 1 : N;
      const first = group[0];
      const lastCell = group[group.length - 1];
      if (step === 1) {
        if (first % N > 0) candidates.push(first - 1);
        if (lastCell % N < N - 1) candidates.push(lastCell + 1);
      } else {
        if (first >= N) candidates.push(first - N);
        if (lastCell < N * N - N) candidates.push(lastCell + N);
      }
    } else candidates = neighbours(group[0], false);
    candidates = candidates.filter(open);
    if (candidates.length) return candidates[Math.floor(Math.random() * candidates.length)];
  }
  const all = [...Array(N * N).keys()].filter(open);
  const parity = all.filter((i) => (Math.floor(i / N) + (i % N)) % 2 === 0);
  const pool = parity.length ? parity : all;
  return pool[Math.floor(Math.random() * pool.length)];
}

function makeBoard(id, clickable) {
  const cells = [];
  for (let i = 0; i < N * N; i += 1) {
    const cell = document.createElement(clickable ? 'button' : 'span');
    if (cell instanceof HTMLButtonElement) {
      cell.type = 'button';
      cell.addEventListener('click', () => shoot(i));
      cell.addEventListener('focus', () => {
        focus = i;
      });
    }
    cells.push(cell);
  }
  $(id).replaceChildren(...cells);
  return cells;
}
const enemyCells = makeBoard('enemy', true);
const myCells = makeBoard('mine', false);

function drawFleet(id, side) {
  $(id).replaceChildren(
    ...ships[side].map((cells, k) => {
      const boat = document.createElement('span');
      const down = sunk(side, k);
      boat.className = `boat${down ? ' down' : ''}`;
      boat.title = `${NAMES[k]}, ${FLEET[k]}${down ? ', sunk' : ''}`;
      boat.append(...cells.map(() => document.createElement('i')));
      return boat;
    }),
  );
}

function state(side, i, known) {
  const k = owner[side][i];
  if (shots[side][i]) return k < 0 ? 'miss' : sunk(side, k) ? 'sunk' : 'hit';
  return known.has(i) ? 'near' : '';
}

function draw() {
  const knownCpu = cleared(CPU);
  const knownYou = cleared(YOU);
  const words = { miss: 'miss', hit: 'hit', sunk: 'sunk', near: 'empty', '': 'not fired at' };
  enemyCells.forEach((cell, i) => {
    let s = state(CPU, i, knownCpu);
    if (over && !s && owner[CPU][i] >= 0) s = 'ship';
    cell.className = `cell${s ? ` ${s}` : ''}${i === fresh[CPU] ? ' fresh' : ''}`;
    cell.tabIndex = i === focus ? 0 : -1;
    const blocked = over || thinking || shots[CPU][i] === 1 || knownCpu.has(i);
    cell.setAttribute('aria-disabled', String(blocked));
    cell.setAttribute('aria-label', `${at(i)}: ${words[s] ?? 'ship'}`);
  });
  myCells.forEach((cell, i) => {
    const s = state(YOU, i, knownYou);
    const ship = owner[YOU][i] >= 0 && !s ? ' ship' : '';
    cell.className = `cell${s ? ` ${s}` : ''}${ship}${i === fresh[YOU] ? ' fresh' : ''}`;
  });
  drawFleet('enemy-fleet', CPU);
  drawFleet('my-fleet', YOU);
  let text = note || 'Fire at the enemy waters';
  if (over)
    text = allSunk(CPU)
      ? 'You sank the whole fleet. You win!'
      : 'Your fleet is sunk. The computer wins';
  $('status').textContent = text;
  const fired = shots[CPU].reduce((a, b) => a + b, 0);
  const hits = ships[CPU].flat().filter((i) => shots[CPU][i]).length;
  $('shots').textContent = fired
    ? `${fired} shot${fired === 1 ? '' : 's'}, ${hits} hit${hits === 1 ? '' : 's'} (${Math.round((hits / fired) * 100)}%)`
    : 'No shots yet';
  $('s-won').textContent = String(score.won);
  $('s-lost').textContent = String(score.lost);
  $('shuffle').disabled = fired > 0 || over;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    dash.storage.set('score', score).catch(failed);
    const game = {
      you: ships[YOU],
      cpu: ships[CPU],
      a: shots[CPU].join(''),
      b: shots[YOU].join(''),
    };
    (over ? dash.storage.remove('game') : dash.storage.set('game', game)).catch(failed);
  }, 800);
}

function say(who, i, r) {
  const name = NAMES[r.k];
  if (who === YOU)
    return r.kind === 'miss'
      ? `${at(i)}: miss`
      : r.kind === 'hit'
        ? `${at(i)}: hit!`
        : `You sank the ${name}!`;
  return r.kind === 'miss'
    ? `It fired at ${at(i)} and missed`
    : r.kind === 'hit'
      ? `It hit your ship at ${at(i)}`
      : `It sank your ${name}`;
}

function shoot(i) {
  if (over || thinking || shots[CPU][i] || cleared(CPU).has(i)) return;
  focus = i;
  const r = fire(CPU, i);
  note = say(YOU, i, r);
  if (allSunk(CPU)) {
    over = true;
    score.won += 1;
  }
  save();
  draw();
  if (!over) cpuTurn(note);
}

function cpuTurn(mine) {
  thinking = true;
  note = `${mine} · Incoming…`;
  draw();
  timer = setTimeout(() => {
    thinking = false;
    const i = choose();
    const r = fire(YOU, i);
    note = `${mine} · ${say(CPU, i, r)}`;
    if (allSunk(YOU)) {
      over = true;
      score.lost += 1;
    }
    save();
    draw();
  }, 550);
}

function newGame() {
  clearTimeout(timer);
  ships = [randomFleet(), randomFleet()];
  shots = [new Uint8Array(N * N), new Uint8Array(N * N)];
  index(YOU);
  index(CPU);
  over = false;
  thinking = false;
  note = '';
  fresh = [-1, -1];
  save();
  draw();
}

// A saved game is two fleets of straight, separate ships and two strings of 100 shots.
function validFleet(list) {
  if (!Array.isArray(list) || list.length !== FLEET.length) return false;
  const seen = new Set();
  return list.every((cells, k) => {
    if (!Array.isArray(cells) || cells.length !== FLEET[k]) return false;
    if (!cells.every((i) => Number.isInteger(i) && i >= 0 && i < N * N && !seen.has(i)))
      return false;
    cells.forEach((i) => seen.add(i));
    const step = cells.length > 1 ? cells[1] - cells[0] : 1;
    if (step !== 1 && step !== N) return false;
    return cells.every(
      (i, j) =>
        i === cells[0] + j * step && (step === N || Math.floor(i / N) === Math.floor(cells[0] / N)),
    );
  });
}

function restore(v) {
  const bits = (s) =>
    typeof s === 'string' && /^[01]{100}$/.test(s) ? Uint8Array.from(s, Number) : null;
  const a = bits(v?.a);
  const b = bits(v?.b);
  if (!a || !b || !validFleet(v.you) || !validFleet(v.cpu)) return false;
  ships = [v.you, v.cpu];
  shots = [b, a];
  index(YOU);
  index(CPU);
  if (allSunk(YOU) || allSunk(CPU)) return false;
  return true;
}

$('shuffle').addEventListener('click', () => {
  if (over || shots[CPU].some(Boolean)) return;
  ships[YOU] = randomFleet();
  index(YOU);
  save();
  draw();
});
$('new').addEventListener('click', () => {
  const started = shots[CPU].some(Boolean);
  if (started && !over && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New game again to give up this one';
    return;
  }
  newArmed = 0;
  newGame();
});
$('enemy').addEventListener('keydown', (e) => {
  const d = { ArrowUp: -N, ArrowDown: N, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (d === undefined) return;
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
  enemyCells[focus].focus();
});

if (restore(await dash.storage.get('game').catch(() => undefined))) {
  const mine = shots[CPU].reduce((x, y) => x + y, 0);
  const theirs = shots[YOU].reduce((x, y) => x + y, 0);
  draw();
  if (mine > theirs) cpuTurn('Your shot is in');
} else newGame();
