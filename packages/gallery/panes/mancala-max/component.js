// The sowing game against a computer with four levels: an alpha-beta search, deepened step by
// step inside a time budget, that counts extra turns. Seeds per pit, capture and end rules,
// undo, hints and a move log; the record per level and the game in progress are in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const YOU = 0;
const CPU = 1;
const STORE = [6, 13];
const LEVELS = {
  Easy: { depth: 1, random: 0.35, budget: 60 },
  Medium: { depth: 3, random: 0, budget: 120 },
  Hard: { depth: 7, random: 0, budget: 220 },
  Expert: { depth: 24, random: 0, budget: 200 },
};
const SEEDS = ['3', '4', '5', '6'];
const CAPTURES = ['If opposite has seeds', 'Always', 'Off'];
const LEFTOVERS = ['To owner', 'To last mover'];
const RESULTS = ['won', 'lost', 'draw'];
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const emptyRecord = () =>
  Object.fromEntries(Object.keys(LEVELS).map((l) => [l, { won: 0, lost: 0, draw: 0, best: 0 }]));
const savedRecord = /** @type {any} */ (await dash.storage.get('record').catch(() => undefined));
let record = emptyRecord();
for (const l of Object.keys(LEVELS))
  for (const k of [...RESULTS, 'best']) record[l][k] = count(savedRecord?.[l]?.[k]);

// pits[0..5] your row left to right, [6] your store, [7..12] the computer's row (drawn right to
// left along the top), [13] its store. Seeds travel up the indices.
let pits = new Array(14).fill(0);
let rules = { capture: CAPTURES[0], leftovers: LEFTOVERS[0] };
/** @type {number} */
let turn = YOU;
let starter = CPU;
let over = false;
let busy = false;
let help = false;
let from = -1;
let last = -1;
let hint = -1;
let note = '';
let log = [];
let undoStack = [];
let gen = 0;
let animate = true;
let timer;

const cpuToMove = () => !over && turn === CPU;
const own = (i, who) => (who === YOU ? i >= 0 && i <= 5 : i >= 7 && i <= 12);
const base = (who) => (who === YOU ? 0 : 7);
const sideSum = (p, who) => {
  let s = 0;
  for (let j = 0; j < 6; j += 1) s += p[base(who) + j];
  return s;
};
const legal = (p, who) => [0, 1, 2, 3, 4, 5].map((k) => k + base(who)).filter((i) => p[i] > 0);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Sows pit i in place for `who` under the chosen rules.
function sow(p, i, who, path) {
  const skip = STORE[1 - who];
  let n = p[i];
  let k = i;
  p[i] = 0;
  while (n > 0) {
    k = (k + 1) % 14;
    if (k === skip) continue;
    p[k] += 1;
    n -= 1;
    if (path) path.push(k);
  }
  let captured = 0;
  if (rules.capture !== 'Off' && own(k, who) && p[k] === 1) {
    if (p[12 - k] > 0 || rules.capture === 'Always') {
      captured = p[12 - k] + 1;
      p[STORE[who]] += captured;
      p[k] = 0;
      p[12 - k] = 0;
    }
  }
  let ended = false;
  if (sideSum(p, YOU) === 0 || sideSum(p, CPU) === 0) {
    ended = true;
    for (const side of [YOU, CPU])
      for (let j = 0; j < 6; j += 1) {
        const idx = base(side) + j;
        p[rules.leftovers === 'To owner' ? STORE[side] : STORE[who]] += p[idx];
        p[idx] = 0;
      }
  }
  return { last: k, captured, extra: k === STORE[who] && !ended, ended };
}

// Moves that end in the mover's own store first: alpha-beta cuts more with good moves early.
function ordered(p, who) {
  const moves = legal(p, who);
  return moves.sort((a, b) => {
    const ea = p[a] === STORE[who] - a ? 1 : 0;
    const eb = p[b] === STORE[who] - b ? 1 : 0;
    return eb - ea || b - a;
  });
}

function evaluate(p) {
  let v = p[13] - p[6];
  if (rules.leftovers === 'To owner') v += 0.25 * (sideSum(p, CPU) - sideSum(p, YOU));
  return v;
}

// Alpha-beta minimax, values from the computer's side. An extra turn keeps the same player.
function search(who, maxDepth, budget) {
  const deadline = performance.now() + budget;
  let nodes = 0;
  let aborted = false;
  const ab = (p, q, depth, alpha, beta) => {
    nodes += 1;
    if ((nodes & 511) === 0 && performance.now() > deadline) aborted = true;
    if (aborted) return 0;
    if (depth === 0) return evaluate(p);
    const moves = ordered(p, q);
    if (moves.length === 0) return evaluate(p);
    let best = q === CPU ? -Infinity : Infinity;
    for (const m of moves) {
      const c = p.slice();
      const r = sow(c, m, q, null);
      const diff = c[13] - c[6];
      const v = r.ended
        ? Math.sign(diff) * 1000 + diff
        : ab(c, r.extra ? q : 1 - q, depth - 1, alpha, beta);
      if (aborted) return 0;
      if (q === CPU) {
        if (v > best) best = v;
        if (v > alpha) alpha = v;
      } else {
        if (v < best) best = v;
        if (v < beta) beta = v;
      }
      if (alpha >= beta) break;
    }
    return best;
  };
  let rootMoves = ordered(pits, who);
  let result = { scores: new Map(rootMoves.map((m) => [m, 0])), depth: 0 };
  for (let d = 1; d <= maxDepth; d += 1) {
    const scores = new Map();
    for (const m of rootMoves) {
      const c = pits.slice();
      const r = sow(c, m, who, null);
      const diff = c[13] - c[6];
      const v = r.ended
        ? Math.sign(diff) * 1000 + diff
        : ab(c, r.extra ? who : 1 - who, d - 1, -Infinity, Infinity);
      if (aborted) break;
      scores.set(m, who === CPU ? v : -v);
    }
    if (aborted) break;
    result = { scores, depth: d };
    rootMoves = [...rootMoves].sort((a, b) => scores.get(b) - scores.get(a));
    if (Math.max(...scores.values()) > 900) break; // a sure win is found
  }
  return result;
}

function pick(who, level) {
  const L = LEVELS[level];
  const moves = legal(pits, who);
  if (Math.random() < L.random)
    return { move: moves[Math.floor(Math.random() * moves.length)], depth: 0, top: 0 };
  const { scores, depth } = search(who, L.depth, L.budget);
  const top = Math.max(...scores.values());
  const good = [...scores].filter(([, v]) => v >= top - 0.01).map(([m]) => m);
  return { move: good[Math.floor(Math.random() * good.length)], depth, top };
}

// The board: the computer's store on the left, its pits along the top, yours along the bottom.
const cellsEl = [];
function build() {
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
    else {
      el.style.gridColumn = String(2 + (i > 6 ? 12 - i : i));
      el.style.gridRow = i > 6 ? '1' : '2';
    }
    cellsEl.push(el);
    items.push(el);
  }
  $('board').replaceChildren(...items);
}

function drawPits(p, drop = -1) {
  p.forEach((v, i) => {
    const el = cellsEl[i];
    const seeds = /** @type {HTMLElement} */ (el.firstChild);
    const shown = Math.min(v, i === 6 || i === 13 ? 30 : 14);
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
    el.classList.toggle('drop', i === drop);
    el.classList.toggle('last', drop < 0 && i === last);
    el.classList.toggle('from', i === from);
    el.classList.toggle('hint', i === hint);
    if (i === 6 || i === 13)
      el.setAttribute('aria-label', `${i === 6 ? 'Your' : 'Computer'} store: ${v}`);
    else if (i < 6) {
      el.setAttribute('aria-disabled', String(over || busy || turn !== YOU || v === 0));
      el.setAttribute(
        'aria-label',
        `Your pit ${i + 1}: ${v} seed${v === 1 ? '' : 's'}${i === hint ? ', suggested' : ''}`,
      );
    } else el.setAttribute('aria-label', `Computer pit ${13 - i}: ${v}`);
  });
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
      const r = record[l];
      tr.append(
        cell('td', l),
        ...RESULTS.map((k) => cell('td', String(r[k]))),
        cell('td', r.best ? `+${r.best}` : '–'),
      );
      return tr;
    }),
  );
  $('log').replaceChildren(
    ...log
      .map((m, k) => {
        const li = document.createElement('li');
        const parts = [`${k + 1}. Pit ${m.pit}`, `${m.seeds} seed${m.seeds === 1 ? '' : 's'}`];
        if (m.captured) parts.push(`took ${m.captured}`);
        if (m.extra) parts.push('again');
        li.append(cell('span', '', `who ${m.who === CPU ? 'cpu' : 'you'}`));
        li.append(cell('span', parts.join(' · '), 'what'));
        li.title = m.who === CPU ? 'Computer' : 'You';
        return li;
      })
      .reverse(),
  );
  $('no-log').hidden = log.length > 0;
}

function draw() {
  drawPits(pits);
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
  } else if (busy && turn === CPU) text = note ? `${note} · Computer's turn` : 'Computer’s turn…';
  else if (hint >= 0) text = `Hint: try pit ${hint + 1}`;
  $('status').textContent = text;
  $('undo').disabled = over || busy || undoStack.length === 0;
  $('hint').disabled = over || busy || turn !== YOU;
  drawSide();
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const failed = (err) => dash.log('not saved:', err.code ?? err);
    dash.storage.set('record', record).catch(failed);
    const game = {
      pits,
      turn,
      starter,
      help,
      log,
      level: $('level').value,
      seeds: $('seeds').value,
      capture: rules.capture,
      leftovers: rules.leftovers,
    };
    (over ? dash.storage.remove('game') : dash.storage.set('game', game)).catch(failed);
  }, 600);
}

function finish() {
  over = true;
  const level = $('level').value;
  const a = pits[6];
  const b = pits[13];
  const r = record[level];
  if (a > b) {
    r.won += 1;
    r.best = Math.max(r.best, a - b);
  } else if (b > a) r.lost += 1;
  else r.draw += 1;
}

async function doMove(i, who) {
  const g = gen;
  const before = pits.slice();
  const path = [];
  const seeds = pits[i];
  const r = sow(pits, i, who, path);
  hint = -1;
  from = i;
  if (animate && !reduced) {
    const shown = before.slice();
    shown[i] = 0;
    const step = Math.max(35, Math.min(110, 900 / path.length));
    for (const k of path) {
      shown[k] += 1;
      drawPits(shown, k);
      await sleep(step);
      if (g !== gen) return;
    }
    await sleep(120);
    if (g !== gen) return;
  }
  last = r.last;
  log.push({ who, pit: i < 6 ? i + 1 : 13 - i, seeds, captured: r.captured, extra: r.extra });
  const name = who === YOU ? 'You' : 'The computer';
  if (r.captured) note = `${name} captured ${r.captured}`;
  else if (r.extra) note = who === YOU ? 'Your store: go again' : 'The computer goes again';
  else note = '';
  if (r.ended) finish();
  else turn = r.extra ? who : 1 - who;
  save();
}

async function play(i) {
  if (over || busy || turn !== YOU || i < 0 || i > 5 || pits[i] === 0) return;
  const g = gen;
  undoStack.push({ pits: pits.slice(), log: log.length, note });
  busy = true;
  draw();
  await doMove(i, YOU);
  if (g !== gen) return;
  busy = false;
  draw();
  if (cpuToMove()) cpuTurn();
}

function cpuTurn() {
  const g = gen;
  busy = true;
  draw();
  timer = setTimeout(async () => {
    const level = $('level').value;
    const { move, depth, top } = pick(CPU, level);
    let verdict = '';
    if (top > 900) verdict = ', and it sees a sure win';
    else if (top < -900) verdict = ', and it sees you can win';
    $('think').textContent =
      depth === 0
        ? 'The computer played on a hunch.'
        : `The computer looked ${depth} move${depth === 1 ? '' : 's'} ahead${verdict}.`;
    await doMove(move, CPU);
    if (g !== gen) return;
    busy = false;
    draw();
    if (cpuToMove()) cpuTurn();
  }, 300);
}

function undo() {
  if (over || busy || undoStack.length === 0) return;
  const s = undoStack.pop();
  pits = s.pits;
  log = log.slice(0, s.log);
  note = '';
  turn = YOU;
  help = true;
  from = -1;
  last = -1;
  hint = -1;
  save();
  draw();
}

function showHint() {
  if (over || busy || turn !== YOU) return;
  const { scores } = search(YOU, 24, 250);
  const top = Math.max(...scores.values());
  hint = [...scores].find(([, v]) => v === top)?.[0] ?? -1;
  help = true;
  draw();
  if (hint >= 0) cellsEl[hint].focus();
}

function newGame(first) {
  clearTimeout(timer);
  gen += 1;
  const n = Number($('seeds').value);
  rules = { capture: $('capture').value, leftovers: $('leftovers').value };
  pits = [n, n, n, n, n, n, 0, n, n, n, n, n, n, 0];
  starter = first ?? nextStarter();
  turn = starter;
  over = false;
  busy = false;
  help = false;
  from = -1;
  last = -1;
  hint = -1;
  note = '';
  log = [];
  undoStack = [];
  $('think').textContent = 'The computer has not moved yet.';
  save();
  draw();
  if (starter === CPU) cpuTurn();
}

function nextStarter() {
  if (dash.props.first === 'You') return YOU;
  if (dash.props.first === 'Computer') return CPU;
  return 1 - starter;
}

function options(id, list) {
  $(id).replaceChildren(
    ...list.map((v) => {
      const option = document.createElement('option');
      option.textContent = v;
      return option;
    }),
  );
  $(id).addEventListener('change', () => newGame());
}
options('level', Object.keys(LEVELS));
options('seeds', SEEDS);
options('capture', CAPTURES);
options('leftovers', LEFTOVERS);

// A saved game must add up to 12 times its seeds per pit, under rules this pane knows.
function restore(v) {
  const p = v?.pits;
  if (!Array.isArray(p) || p.length !== 14 || !p.every((x) => Number.isInteger(x) && x >= 0))
    return false;
  if (!SEEDS.includes(v.seeds) || !(v.level in LEVELS)) return false;
  if (!CAPTURES.includes(v.capture) || !LEFTOVERS.includes(v.leftovers)) return false;
  if (p.reduce((a, b) => a + b, 0) !== Number(v.seeds) * 12) return false;
  if (sideSum(p, YOU) === 0 || sideSum(p, CPU) === 0) return false;
  $('level').value = v.level;
  $('seeds').value = v.seeds;
  $('capture').value = v.capture;
  $('leftovers').value = v.leftovers;
  rules = { capture: v.capture, leftovers: v.leftovers };
  pits = p;
  turn = v.turn === CPU ? CPU : YOU;
  starter = v.starter === CPU ? CPU : YOU;
  help = v.help === true;
  log = (Array.isArray(v.log) ? v.log : [])
    .filter(
      (m) =>
        (m?.who === YOU || m?.who === CPU) &&
        Number.isInteger(m.pit) &&
        m.pit >= 1 &&
        m.pit <= 6 &&
        Number.isInteger(m.seeds) &&
        Number.isInteger(m.captured),
    )
    .map((m) => ({ ...m, extra: m.extra === true }))
    .slice(-200);
  return true;
}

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
build();
$('new').addEventListener('click', () => newGame());
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target).closest?.('select, input')) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= 6) play(n - 1);
  else if (e.key === 'u' || e.key === 'U') undo();
  else if (e.key === 'h' || e.key === 'H') showHint();
});

function applyProps(props) {
  animate = props.animate !== false;
  $('level').value = props.level in LEVELS ? props.level : 'Medium';
  $('seeds').value = SEEDS.includes(String(props.seeds)) ? String(props.seeds) : '4';
  $('capture').value = CAPTURES.includes(String(props.capture)) ? props.capture : CAPTURES[0];
  $('leftovers').value = LEFTOVERS.includes(String(props.leftovers))
    ? props.leftovers
    : LEFTOVERS[0];
  newGame();
}
dash.onProps(applyProps);
if (restore(await dash.storage.get('game').catch(() => undefined))) {
  animate = dash.props.animate !== false;
  draw();
  if (turn === CPU) cpuTurn();
} else applyProps(dash.props);
