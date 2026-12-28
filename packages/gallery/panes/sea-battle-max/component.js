// Sea battle with your own layout: place and rotate each ship, choose the sea size and the shot
// rule, and play a computer that fires at random, hunts and follows hits, or counts every way
// the ships still afloat could lie. Record, accuracy and recent games are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 0;
const CPU = 1;
const SIZES = {
  '8×8': {
    n: 8,
    fleet: [4, 3, 3, 2, 2],
    names: ['cruiser', 'frigate', 'corvette', 'patrol boat', 'tender'],
  },
  '10×10': {
    n: 10,
    fleet: [5, 4, 3, 3, 2],
    names: ['carrier', 'cruiser', 'frigate', 'corvette', 'patrol boat'],
  },
  '12×12': {
    n: 12,
    fleet: [5, 4, 4, 3, 3, 2, 2],
    names: ['carrier', 'cruiser', 'destroyer', 'frigate', 'corvette', 'patrol boat', 'tender'],
  },
};
const LEVELS = ['Easy', 'Medium', 'Hard'];
const RULES = ['One shot each', 'Hit shoots again', 'Salvo'];
const RESULTS = ['won', 'lost'];
const LETTERS = 'ABCDEFGHIJKL';

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const emptyRecord = () =>
  Object.fromEntries(LEVELS.map((l) => [l, { won: 0, lost: 0, shots: 0, hits: 0, best: 0 }]));
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of LEVELS)
  for (const k of ['won', 'lost', 'shots', 'hits', 'best'])
    record[l][k] = count(savedRecord?.[l]?.[k]);
const savedGames = await dash.storage.get('games').catch(() => undefined);
let games = (Array.isArray(savedGames) ? savedGames : [])
  .filter(
    (g) =>
      Number.isFinite(g?.at) &&
      LEVELS.includes(g.level) &&
      g.size in SIZES &&
      RESULTS.includes(g.result) &&
      Number.isInteger(g.shots) &&
      Number.isInteger(g.hits) &&
      g.shots > 0,
  )
  .slice(0, 20);

let N = 10;
let FLEET = SIZES['10×10'].fleet;
let NAMES = SIZES['10×10'].names;
let sizeKey = '10×10';
let touch = false;
let phase = 'place'; // place, battle or over
/** @type {(number[] | null)[]} your ships while you place them */
let placed = [];
let down = false;
let hover = -1;
/** @type {number[][][]} */
let ships = [[], []];
/** @type {Uint8Array[]} shots[side] = the shots fired at that side's sea */
let shots = [new Uint8Array(100), new Uint8Array(100)];
/** @type {Int8Array[]} */
let owner = [new Int8Array(100), new Int8Array(100)];
/** @type {number} */
let turn = YOU;
let left = 1;
let fresh = [new Set(), new Set()];
let note = '';
let focus = [0, 0];
let newArmed = 0;
let timer;
let enemyCells = [];
let myCells = [];

const at = (i) => `${LETTERS[i % N]}${Math.floor(i / N) + 1}`;
const level = () => $('level').value;
const rule = () => $('rule').value;

function neighbours(i, diagonal) {
  const r = Math.floor(i / N);
  const c = i % N;
  const out = [];
  for (let dr = -1; dr <= 1; dr += 1)
    for (let dc = -1; dc <= 1; dc += 1) {
      if ((!dr && !dc) || (!diagonal && dr && dc)) continue;
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < N && cc >= 0 && cc < N) out.push(rr * N + cc);
    }
  return out;
}

function line(start, len, vertical) {
  const r = Math.floor(start / N);
  const c = start % N;
  if ((vertical ? r : c) + len > N) return null;
  return Array.from({ length: len }, (_, j) => start + j * (vertical ? N : 1));
}

function takenBy(list) {
  const taken = new Int8Array(N * N).fill(-1);
  list.forEach((cells, k) => cells?.forEach((i) => (taken[i] = k)));
  return taken;
}

const fits = (cells, taken) =>
  cells.every((i) => taken[i] < 0 && (touch || neighbours(i, true).every((n) => taken[n] < 0)));

// Fills the empty places of a fleet at random; starts over from nothing if it gets stuck.
function fill(partial) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const list = attempt < 200 ? partial.slice() : FLEET.map(() => null);
    const taken = takenBy(list);
    let ok = true;
    for (let k = 0; k < FLEET.length && ok; k += 1) {
      if (list[k]) continue;
      ok = false;
      for (let tries = 0; tries < 200 && !ok; tries += 1) {
        const cells = line(Math.floor(Math.random() * N * N), FLEET[k], Math.random() < 0.5);
        if (!cells || !fits(cells, taken)) continue;
        cells.forEach((i) => (taken[i] = k));
        list[k] = cells;
        ok = true;
      }
    }
    if (ok) return /** @type {number[][]} */ (list);
  }
  return FLEET.map((len, k) => Array.from({ length: len }, (_, j) => k * 2 * N + j));
}

function index(side) {
  owner[side] = takenBy(ships[side]);
}

const sunk = (side, k) => ships[side][k].every((i) => shots[side][i]);
const allSunk = (side) => ships[side].every((_, k) => sunk(side, k));
const afloat = (side) => ships[side].filter((_, k) => !sunk(side, k)).length;
const perTurn = (side) => (rule() === 'Salvo' ? Math.max(1, afloat(side)) : 1);
const total = (a) => a.reduce((x, y) => x + y, 0);
const hitsOn = (side) => ships[side].flat().filter((i) => shots[side][i]).length;

// When ships may not touch, the water around a sunk ship is known to be empty.
function cleared(side) {
  const out = new Set();
  if (touch) return out;
  ships[side].forEach((cells, k) => {
    if (!sunk(side, k)) return;
    for (const i of cells) for (const n of neighbours(i, true)) if (owner[side][n] < 0) out.add(n);
  });
  return out;
}

// --- the computer's aim -------------------------------------------------------------------

function knowledge() {
  const known = cleared(YOU);
  const open = (i) => !shots[YOU][i] && !known.has(i);
  const hits = [];
  for (let i = 0; i < N * N; i += 1)
    if (shots[YOU][i] && owner[YOU][i] >= 0 && !sunk(YOU, owner[YOU][i])) hits.push(i);
  return { open, hits };
}

const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

function follow(open, hits) {
  const group = [hits[0]];
  for (let g = 0; g < group.length; g += 1)
    for (const n of neighbours(group[g], false))
      if (hits.includes(n) && !group.includes(n)) group.push(n);
  let candidates = [];
  if (group.length > 1) {
    group.sort((a, b) => a - b);
    const across = Math.floor(group[0] / N) === Math.floor(group[1] / N);
    const first = group[0];
    const end = group[group.length - 1];
    if (across) {
      if (first % N > 0) candidates.push(first - 1);
      if (end % N < N - 1) candidates.push(end + 1);
    } else {
      if (first >= N) candidates.push(first - N);
      if (end < N * N - N) candidates.push(end + N);
    }
    candidates = candidates.filter(open);
  }
  // Ships may touch, so a line can be two ships: then try around every hit.
  if (!candidates.length) candidates = hits.flatMap((h) => neighbours(h, false)).filter(open);
  return candidates.length ? pickOne(candidates) : -1;
}

// Counts every placement of every ship still afloat that agrees with what is known.
function density(open, hits) {
  const heat = new Float64Array(N * N);
  const isHit = new Uint8Array(N * N);
  hits.forEach((h) => (isHit[h] = 1));
  const lengths = FLEET.filter((_, k) => !sunk(YOU, k));
  for (const len of lengths)
    for (let s = 0; s < N * N; s += 1)
      for (const vertical of [false, true]) {
        const cells = line(s, len, vertical);
        if (!cells || !cells.every((i) => isHit[i] || open(i))) continue;
        const covered = cells.filter((i) => isHit[i]).length;
        if (hits.length && !covered) continue;
        if (!touch && hits.length) {
          const inside = new Set(cells);
          const touching = cells.some((i) =>
            neighbours(i, true).some((n) => isHit[n] && !inside.has(n)),
          );
          if (touching) continue;
        }
        const w = hits.length ? covered * covered * 4 : 1;
        for (const i of cells) if (!isHit[i]) heat[i] += w;
      }
  let best = -1;
  let top = 0;
  for (let i = 0; i < N * N; i += 1)
    if (open(i) && (heat[i] > top || (heat[i] === top && top > 0 && Math.random() < 0.3))) {
      top = heat[i];
      best = i;
    }
  return best;
}

function choose() {
  const { open, hits } = knowledge();
  const all = [...Array(N * N).keys()].filter(open);
  const lvl = level();
  let pick = -1;
  if (lvl === 'Hard') pick = density(open, hits);
  else if (hits.length && (lvl === 'Medium' || Math.random() < 0.4)) pick = follow(open, hits);
  if (pick >= 0) return pick;
  if (lvl === 'Easy') return pickOne(all);
  const smallest = Math.min(...FLEET.filter((_, k) => !sunk(YOU, k)));
  const grid = all.filter((i) => (Math.floor(i / N) + (i % N)) % smallest === 0);
  return pickOne(grid.length ? grid : all);
}

// --- the boards ---------------------------------------------------------------------------

function makeBoard(id, side) {
  const cells = [];
  for (let i = 0; i < N * N; i += 1) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.addEventListener('click', () => (side === CPU ? shoot(i) : placeAt(i)));
    cell.addEventListener('focus', () => {
      focus[side] = i;
      if (side === YOU && phase === 'place') {
        hover = i;
        draw();
      }
    });
    if (side === YOU)
      cell.addEventListener('mouseenter', () => {
        if (phase !== 'place') return;
        hover = i;
        draw();
      });
    cells.push(cell);
  }
  const board = $(id);
  board.style.setProperty('--n', String(N));
  board.setAttribute('aria-label', `${side === CPU ? 'Enemy waters' : 'Your fleet'}, ${N} by ${N}`);
  board.replaceChildren(...cells);
  return cells;
}

function setup(key) {
  sizeKey = key in SIZES ? key : '10×10';
  ({ n: N, fleet: FLEET, names: NAMES } = SIZES[sizeKey]);
  enemyCells = makeBoard('enemy', CPU);
  myCells = makeBoard('mine', YOU);
  focus = [0, 0];
}

const current = () => placed.findIndex((c) => !c);

function preview() {
  const k = current();
  if (phase !== 'place' || k < 0 || hover < 0) return null;
  const len = FLEET[k];
  let r = Math.floor(hover / N);
  let c = hover % N;
  if (down) r = Math.min(r, N - len);
  else c = Math.min(c, N - len);
  const cells = line(r * N + c, len, down);
  return { cells, ok: fits(cells, takenBy(placed)) };
}

function placeAt(i) {
  if (phase !== 'place') return;
  const taken = takenBy(placed);
  if (taken[i] >= 0) {
    const k = taken[i];
    const cells = placed[k];
    down = cells.length > 1 && cells[1] - cells[0] === N;
    placed[k] = null;
    hover = cells[0];
    draw();
    return;
  }
  hover = i;
  const p = preview();
  if (p?.ok) {
    placed[current()] = p.cells;
    hover = -1; // the next ship's outline waits for the pointer to move
  }
  draw();
}

function rotate() {
  if (phase !== 'place') return;
  down = !down;
  draw();
}

function randomLayout() {
  if (phase !== 'place') return;
  placed = fill(current() < 0 ? FLEET.map(() => null) : placed);
  draw();
}

function start() {
  if (phase !== 'place' || current() >= 0) return;
  ships = [/** @type {number[][]} */ (placed.map((c) => c.slice())), fill(FLEET.map(() => null))];
  shots = [new Uint8Array(N * N), new Uint8Array(N * N)];
  index(YOU);
  index(CPU);
  phase = 'battle';
  turn = YOU;
  left = perTurn(YOU);
  fresh = [new Set(), new Set()];
  hover = -1;
  note = '';
  save();
  draw();
  enemyCells[focus[CPU]].focus();
}

// --- the battle ---------------------------------------------------------------------------

function fire(side, i) {
  shots[side][i] = 1;
  fresh[side].add(i);
  const k = owner[side][i];
  if (k < 0) return 'miss';
  return sunk(side, k) ? `sank ${side === CPU ? 'the' : 'your'} ${NAMES[k]}` : 'hit';
}

function shoot(i) {
  if (phase !== 'battle' || turn !== YOU || shots[CPU][i] || cleared(CPU).has(i)) return;
  focus[CPU] = i;
  if (left === perTurn(YOU) || rule() !== 'Salvo') fresh[CPU] = new Set();
  const r = fire(CPU, i);
  note = `${at(i)}: ${r === 'hit' ? 'hit!' : r === 'miss' ? 'miss' : `you ${r}!`}`;
  if (allSunk(CPU)) {
    end('won');
    return;
  }
  if (!(rule() === 'Hit shoots again' && r !== 'miss')) left -= 1;
  if (left <= 0) cpuTurn();
  save();
  draw();
}

function cpuTurn() {
  turn = CPU;
  left = perTurn(CPU);
  fresh[YOU] = new Set();
  const said = [];
  const mine = note;
  const step = () => {
    timer = setTimeout(() => {
      const i = choose();
      const r = fire(YOU, i);
      said.push(`${at(i)} ${r}`);
      note = `${mine} · Computer: ${said.slice(-3).join(', ')}`;
      if (allSunk(YOU)) {
        end('lost');
        return;
      }
      if (!(rule() === 'Hit shoots again' && r !== 'miss')) left -= 1;
      if (left > 0) {
        draw();
        step();
        return;
      }
      turn = YOU;
      left = perTurn(YOU);
      save();
      draw();
    }, 420);
  };
  step();
}

function end(result) {
  phase = 'over';
  clearTimeout(timer);
  const fired = total(shots[CPU]);
  const hits = hitsOn(CPU);
  const r = record[level()];
  r[result] += 1;
  r.shots += fired;
  r.hits += hits;
  if (result === 'won') r.best = r.best ? Math.min(r.best, fired) : fired;
  games = [
    { at: Date.now(), level: level(), size: sizeKey, rule: rule(), result, shots: fired, hits },
    ...games,
  ].slice(0, 20);
  save();
  draw();
}

// --- drawing ------------------------------------------------------------------------------

function drawFleet(id, side) {
  const k0 = current();
  $(id).replaceChildren(
    ...FLEET.map((len, k) => {
      const boat = document.createElement('span');
      let cls = '';
      let tail = '';
      if (phase === 'place' && side === YOU) {
        if (k === k0) [cls, tail] = [' next', ', next to place'];
        else if (!placed[k]) [cls, tail] = [' down', ', not placed'];
      } else if (phase !== 'place' && sunk(side, k)) [cls, tail] = [' down', ', sunk'];
      boat.className = `boat${cls}`;
      boat.title = `${NAMES[k]}, ${len}${tail}`;
      boat.append(...Array.from({ length: len }, () => document.createElement('i')));
      return boat;
    }),
  );
}

function shotState(side, i, known) {
  const k = owner[side][i];
  if (shots[side][i]) return k < 0 ? 'miss' : sunk(side, k) ? 'sunk' : 'hit';
  return known.has(i) ? 'near' : '';
}

const WORDS = { miss: 'miss', hit: 'hit', sunk: 'sunk', near: 'empty', ship: 'ship', '': 'open' };

function drawBoards() {
  const battle = phase !== 'place';
  const knownCpu = battle ? cleared(CPU) : new Set();
  const knownYou = battle ? cleared(YOU) : new Set();
  $('enemy').classList.toggle('dim', !battle);
  enemyCells.forEach((cell, i) => {
    let s = battle ? shotState(CPU, i, knownCpu) : '';
    if (phase === 'over' && !s && owner[CPU][i] >= 0) s = 'ship';
    cell.className = `cell${s ? ` ${s}` : ''}${fresh[CPU].has(i) ? ' fresh' : ''}`;
    cell.tabIndex = i === focus[CPU] ? 0 : -1;
    const blocked = phase !== 'battle' || turn !== YOU || s !== '';
    cell.setAttribute('aria-disabled', String(blocked));
    cell.setAttribute('aria-label', `${at(i)}: ${WORDS[s]}`);
  });
  const p = preview();
  const ghost = new Set(p?.cells ?? []);
  const taken = takenBy(battle ? ships[YOU] : placed);
  myCells.forEach((cell, i) => {
    let s = battle ? shotState(YOU, i, knownYou) : '';
    if (!s && taken[i] >= 0) s = 'ship';
    if (ghost.has(i)) s = p.ok ? 'ghost' : 'bad';
    cell.className = `cell${s ? ` ${s}` : ''}${fresh[YOU].has(i) ? ' fresh' : ''}`;
    cell.tabIndex = i === focus[YOU] ? 0 : -1;
    cell.setAttribute('aria-disabled', String(battle));
    cell.setAttribute(
      'aria-label',
      `${at(i)}: ${s === 'ghost' ? 'place here' : s === 'bad' ? 'does not fit' : WORDS[s]}`,
    );
  });
}

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

const pct = (hits, fired) => (fired ? `${Math.round((hits / fired) * 100)}%` : '–');

function el(tag, text, cls = '') {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function drawSide() {
  $('record').replaceChildren(
    ...LEVELS.map((l) => {
      const r = record[l];
      const tr = document.createElement('tr');
      if (l === level()) tr.className = 'now';
      tr.append(
        el('td', l),
        el('td', String(r.won)),
        el('td', String(r.lost)),
        el('td', pct(r.hits, r.shots)),
        el('td', r.best ? String(r.best) : '–'),
      );
      return tr;
    }),
  );
  $('games').replaceChildren(
    ...games.map((g) => {
      const li = document.createElement('li');
      const info = `${ago(g.at)} · ${g.level} · ${g.size} · ${g.shots} shots, ${pct(g.hits, g.shots)}`;
      li.title = g.rule ?? '';
      li.append(
        el('span', g.result === 'won' ? 'Won' : 'Lost', `r ${g.result}`),
        el('span', info, 'info'),
      );
      return li;
    }),
  );
  $('no-games').hidden = games.length > 0;
}

function draw() {
  drawBoards();
  drawFleet('enemy-fleet', CPU);
  drawFleet('my-fleet', YOU);
  const k = current();
  let text;
  if (phase === 'place')
    text =
      k >= 0
        ? `Place your ${NAMES[k]} (${FLEET[k]}): click your sea, R rotates`
        : 'Fleet ready: press Start';
  else if (phase === 'over')
    text = allSunk(CPU)
      ? 'You sank the whole fleet. You win!'
      : 'Your fleet is sunk. The computer wins';
  else if (turn === CPU) text = note.includes('Computer:') ? note : `${note} · Incoming…`;
  else if (rule() === 'Salvo')
    text = `${note ? `${note} · ` : ''}${left} shot${left === 1 ? '' : 's'} left`;
  else text = note || 'Fire at the enemy waters';
  $('status').textContent = text;
  for (const id of ['rotate', 'random', 'start']) $(id).hidden = phase !== 'place';
  $('rotate').textContent = down ? 'Rotate (down)' : 'Rotate (across)';
  $('start').disabled = k >= 0;
  const fired = total(shots[CPU]);
  const theirs = total(shots[YOU]);
  $('aim').textContent =
    phase === 'place'
      ? `${FLEET.length} ships a side on a ${N} by ${N} sea · ${rule()}${touch ? ' · ships may touch' : ''}`
      : `Your aim: ${fired} shots, ${hitsOn(CPU)} hits (${pct(hitsOn(CPU), fired)}) · Computer: ${theirs} shots, ${hitsOn(YOU)} hits (${pct(hitsOn(YOU), theirs)})`;
  drawSide();
}

// --- storage ------------------------------------------------------------------------------

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    dash.storage.set('record', record).catch(failed);
    dash.storage.set('games', games).catch(failed);
    const game = {
      size: sizeKey,
      level: level(),
      rule: rule(),
      touch,
      you: ships[YOU],
      cpu: ships[CPU],
      a: shots[CPU].join(''),
      b: shots[YOU].join(''),
    };
    (phase === 'battle' ? dash.storage.set('game', game) : dash.storage.remove('game')).catch(
      failed,
    );
  }, 800);
}

function validFleet(list) {
  if (!Array.isArray(list) || list.length !== FLEET.length) return false;
  const seen = new Set();
  return list.every((cells, k) => {
    if (!Array.isArray(cells) || cells.length !== FLEET[k]) return false;
    if (!cells.every((i) => Number.isInteger(i) && i >= 0 && i < N * N && !seen.has(i)))
      return false;
    cells.forEach((i) => seen.add(i));
    const vertical = cells.length > 1 && cells[1] - cells[0] === N;
    const want = line(cells[0], cells.length, vertical);
    return want !== null && want.every((i, j) => i === cells[j]);
  });
}

function restore(v) {
  if (!(v?.size in SIZES) || !LEVELS.includes(v.level) || !RULES.includes(v.rule)) return false;
  setup(v.size);
  const pattern = new RegExp(`^[01]{${N * N}}$`);
  if (
    !validFleet(v.you) ||
    !validFleet(v.cpu) ||
    !pattern.test(String(v.a)) ||
    !pattern.test(String(v.b))
  )
    return false;
  $('size').value = v.size;
  $('level').value = v.level;
  $('rule').value = v.rule;
  touch = v.touch === true;
  ships = [v.you, v.cpu];
  placed = v.you.map((c) => c.slice());
  shots = [Uint8Array.from(v.b, Number), Uint8Array.from(v.a, Number)];
  index(YOU);
  index(CPU);
  if (allSunk(YOU) || allSunk(CPU)) return false;
  phase = 'battle';
  turn = YOU;
  left = perTurn(YOU);
  return true;
}

function newGame(keepLayout) {
  clearTimeout(timer);
  const key = $('size').value;
  const keep = keepLayout && key === sizeKey && placed.length === FLEET.length;
  if (!keep || enemyCells.length !== N * N) setup(key);
  if (!keep) placed = FLEET.map(() => null);
  phase = 'place';
  ships = [[], []];
  shots = [new Uint8Array(N * N), new Uint8Array(N * N)];
  owner = [new Int8Array(N * N).fill(-1), new Int8Array(N * N).fill(-1)];
  fresh = [new Set(), new Set()];
  turn = YOU;
  note = '';
  hover = -1;
  save();
  draw();
}

function options(id, list) {
  $(id).replaceChildren(
    ...list.map((v) => {
      const option = document.createElement('option');
      option.textContent = v;
      return option;
    }),
  );
}
options('level', LEVELS);
options('size', Object.keys(SIZES));
options('rule', RULES);
for (const id of ['level', 'size', 'rule'])
  $(id).addEventListener('change', () => {
    if (phase === 'place' && id !== 'size') draw();
    else newGame(true);
  });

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
$('new').addEventListener('click', () => {
  if (phase === 'battle' && total(shots[CPU]) > 0 && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New game again to give up this battle';
    return;
  }
  newArmed = 0;
  newGame(true);
});
$('rotate').addEventListener('click', rotate);
$('random').addEventListener('click', randomLayout);
$('start').addEventListener('click', start);
$('mine').addEventListener('mouseleave', () => {
  hover = -1;
  if (phase === 'place') draw();
});

function arrows(e, side) {
  const d = { ArrowUp: -N, ArrowDown: N, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (d === undefined) return;
  e.preventDefault();
  const from = focus[side];
  const next = from + d;
  if (
    next < 0 ||
    next >= N * N ||
    (Math.abs(d) === 1 && Math.floor(next / N) !== Math.floor(from / N))
  )
    return;
  focus[side] = next;
  (side === CPU ? enemyCells : myCells)[next].focus();
}
$('enemy').addEventListener('keydown', (e) => arrows(e, CPU));
$('mine').addEventListener('keydown', (e) => arrows(e, YOU));
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  if (e.key === 'r' || e.key === 'R') rotate();
});

function applyProps(props) {
  $('level').value = LEVELS.includes(String(props.level)) ? props.level : 'Medium';
  $('size').value = String(props.size) in SIZES ? props.size : '10×10';
  $('rule').value = RULES.includes(String(props.rule)) ? props.rule : RULES[0];
  touch = props.touch === true;
  newGame(false);
}
dash.onProps(applyProps);
if (restore(await dash.storage.get('game').catch(() => undefined))) draw();
else applyProps(dash.props);
