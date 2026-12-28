// Number puzzles in four levels, made in the pane with a unique solution, plus pencil marks,
// hints, undo, a timer that runs only while you play, and best and average times per level.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const LEVELS = { Easy: 38, Medium: 32, Hard: 27, Expert: 22 };
const NAMES = Object.keys(LEVELS);
const R = [];
const C = [];
const B = [];
for (let i = 0; i < 81; i += 1) {
  R.push(Math.floor(i / 9));
  C.push(i % 9);
  B.push(Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3));
}
const PEERS = R.map((_, i) =>
  [...Array(81).keys()].filter((j) => j !== i && (R[j] === R[i] || C[j] === C[i] || B[j] === B[i])),
);

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function bitCount(m) {
  let n = 0;
  for (let x = m; x; x &= x - 1) n += 1;
  return n;
}

// Counts solutions of a grid (0 = empty), stopping at `limit`, and keeps the first one found.
function solve(grid, limit, random) {
  const g = grid.slice();
  const rows = new Array(9).fill(0);
  const cols = new Array(9).fill(0);
  const boxes = new Array(9).fill(0);
  for (let i = 0; i < 81; i += 1) {
    if (!g[i]) continue;
    const b = 1 << g[i];
    if ((rows[R[i]] | cols[C[i]] | boxes[B[i]]) & b) return { count: 0, first: null };
    rows[R[i]] |= b;
    cols[C[i]] |= b;
    boxes[B[i]] |= b;
  }
  let count = 0;
  let first = null;
  const step = () => {
    let best = -1;
    let mask = 0;
    let fewest = 10;
    for (let i = 0; i < 81; i += 1) {
      if (g[i]) continue;
      const m = 0x3fe & ~(rows[R[i]] | cols[C[i]] | boxes[B[i]]);
      const n = bitCount(m);
      if (n < fewest) {
        best = i;
        mask = m;
        fewest = n;
        if (n === 0) return;
      }
    }
    if (best < 0) {
      count += 1;
      if (first === null) first = g.slice();
      return;
    }
    let digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => mask & (1 << d));
    if (random) digits = shuffled(digits);
    for (const d of digits) {
      const b = 1 << d;
      g[best] = d;
      rows[R[best]] |= b;
      cols[C[best]] |= b;
      boxes[B[best]] |= b;
      step();
      g[best] = 0;
      rows[R[best]] &= ~b;
      cols[C[best]] &= ~b;
      boxes[B[best]] &= ~b;
      if (count >= limit) return;
    }
  };
  step();
  return { count, first };
}

function generate(level) {
  const solution = solve(new Array(81).fill(0), 1, true).first;
  const puzzle = solution.slice();
  let clues = 81;
  for (const i of shuffled([...Array(81).keys()])) {
    if (clues <= LEVELS[level]) break;
    const keep = puzzle[i];
    puzzle[i] = 0;
    if (solve(puzzle, 2, false).count === 1) clues -= 1;
    else puzzle[i] = keep;
  }
  return {
    level,
    puzzle,
    solution,
    entries: new Array(81).fill(0),
    notes: new Array(81).fill(0),
    time: 0,
    hints: 0,
    mistakes: 0,
    started: false,
    hinted: new Set(),
  };
}

const count = (x) => (Number.isInteger(x) && x >= 0 ? Number(x) : 0);

// Everything read back from storage is checked; a saved game that does not add up is dropped.
function restore(v) {
  const digits = (s) => (typeof s === 'string' && /^\d{81}$/.test(s) ? [...s].map(Number) : null);
  const puzzle = digits(v?.p);
  const solution = digits(v?.s);
  const entries = digits(v?.e);
  if (!NAMES.includes(v?.d) || !puzzle || !solution || !entries) return null;
  if (solution.includes(0) || puzzle.some((d, i) => d !== 0 && d !== solution[i])) return null;
  if (solve(solution, 1, false).count !== 1) return null;
  const notes = Array.isArray(v.n) && v.n.length === 81 ? v.n : [];
  return {
    level: v.d,
    puzzle,
    solution,
    entries: entries.map((d, i) => (puzzle[i] ? 0 : d)),
    notes: [...Array(81).keys()].map((i) =>
      Number.isInteger(notes[i]) && !puzzle[i] && !entries[i] ? notes[i] & 0x3fe : 0,
    ),
    time: Math.min(count(v.t), 360000000),
    hints: count(v.h),
    mistakes: count(v.m),
    started: v.st === true,
    hinted: new Set(
      Array.isArray(v.hd)
        ? v.hd.filter((i) => Number.isInteger(i) && i >= 0 && i < 81 && !puzzle[i])
        : [],
    ),
  };
}

function cleanStats(v) {
  const out = {};
  for (const name of NAMES) {
    const s = v?.[name];
    const solved = count(s?.solved);
    out[name] = {
      played: Math.max(count(s?.played), solved),
      solved,
      best: count(s?.best) || null,
      total: count(s?.total),
    };
  }
  return out;
}

const stats = cleanStats(await dash.storage.get('stats').catch(() => undefined));
const props = dash.props;
let game =
  restore(await dash.storage.get('game').catch(() => undefined)) ??
  generate(NAMES.includes(String(props.difficulty)) ? String(props.difficulty) : 'Medium');
let sel = -1;
let notesMode = false;
let autoCheck = false;
let paused = false;
let won = false;
let checked = new Set();
let undo = [];
let newArmed = 0;
let message = '';
let runningSince = null;
let chosen = game.level;
let clockTimer;

const value = (i) => game.puzzle[i] || game.entries[i];
const editable = () => !won && !paused && sel >= 0 && !game.puzzle[sel];
const isWrong = (i) =>
  game.entries[i] !== 0 && game.entries[i] !== game.solution[i] && (autoCheck || checked.has(i));

function candidates(i) {
  let used = 0;
  for (const j of PEERS[i]) used |= 1 << value(j);
  return 0x3fe & ~used;
}

function fmt(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

const elapsed = () => game.time + (runningSince === null ? 0 : Date.now() - runningSince);

function tick() {
  const ms = elapsed();
  $('time').textContent = fmt(ms);
  clearTimeout(clockTimer);
  if (runningSince !== null) clockTimer = setTimeout(tick, 1000 - (ms % 1000));
}

function startClock() {
  if (runningSince !== null || won || paused || !game.started || document.hidden) return;
  runningSince = Date.now();
  tick();
}

function stopClock() {
  if (runningSince === null) return;
  game.time = elapsed();
  runningSince = null;
  tick();
}

let saveTimer;
function saveGame(now) {
  clearTimeout(saveTimer);
  const write = () => {
    const done = won
      ? dash.storage.remove('game')
      : dash.storage.set('game', {
          d: game.level,
          p: game.puzzle.join(''),
          s: game.solution.join(''),
          e: game.entries.join(''),
          n: game.notes,
          t: Math.round(elapsed()),
          h: game.hints,
          m: game.mistakes,
          st: game.started,
          hd: [...game.hinted],
        });
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  };
  if (now) write();
  else saveTimer = setTimeout(write, 1000);
}

function saveStats() {
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
}

const cells = [];
for (let i = 0; i < 81; i += 1) {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.addEventListener('click', () => select(i));
  cell.addEventListener('focus', () => {
    if (sel !== i) select(i);
  });
  cells.push(cell);
}
$('board').replaceChildren(...cells);

const padButtons = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => {
  const button = document.createElement('button');
  button.type = 'button';
  const b = document.createElement('b');
  b.textContent = d ? String(d) : '×';
  const small = document.createElement('small');
  button.append(b, small);
  button.addEventListener('click', () => press(d));
  return button;
});
$('pad').replaceChildren(...padButtons);

function renderCells() {
  const sv = sel >= 0 ? value(sel) : 0;
  const focusable = sel >= 0 ? sel : 0;
  $('board').classList.toggle('won', won);
  $('board').classList.toggle('hide', paused);
  cells.forEach((cell, i) => {
    const v = value(i);
    const given = game.puzzle[i] !== 0;
    const wrong = isWrong(i);
    const marks = v ? 0 : game.notes[i];
    if (v) cell.textContent = String(v);
    else if (marks) {
      const grid = document.createElement('span');
      grid.className = 'notes';
      for (let d = 1; d <= 9; d += 1) {
        const mark = document.createElement('i');
        const on = (marks & (1 << d)) !== 0;
        mark.textContent = on ? String(d) : '';
        if (on && d === sv) mark.className = 'hit';
        grid.append(mark);
      }
      cell.replaceChildren(grid);
    } else cell.textContent = '';
    const cls = ['cell'];
    if (given) cls.push('given');
    if (game.hinted.has(i)) cls.push('hinted');
    if (C[i] === 2 || C[i] === 5) cls.push('c3');
    if (R[i] === 2 || R[i] === 5) cls.push('r3');
    if (sel >= 0 && i !== sel && (R[i] === R[sel] || C[i] === C[sel] || B[i] === B[sel]))
      cls.push('peer');
    if (sv && v === sv && i !== sel) cls.push('same');
    if (i === sel) cls.push('sel');
    if (wrong) cls.push('wrong');
    cell.className = cls.join(' ');
    cell.tabIndex = i === focusable ? 0 : -1;
    const noteList = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => marks & (1 << d)).join(' ');
    let label = `Row ${R[i] + 1}, column ${C[i] + 1}: `;
    if (paused) label += 'hidden';
    else if (v) label += `${v}${given ? ', given' : ''}${wrong ? ', wrong' : ''}`;
    else label += noteList ? `empty, notes ${noteList}` : 'empty';
    cell.setAttribute('aria-label', label);
  });
}

function render() {
  renderCells();
  const placed = new Array(10).fill(0);
  for (let i = 0; i < 81; i += 1) placed[value(i)] += 1;
  padButtons.forEach((button, k) => {
    const d = k < 9 ? k + 1 : 0;
    const left = d ? Math.max(9 - placed[d], 0) : 0;
    button.querySelector('small').textContent = d ? `${left} left` : 'clear';
    button.classList.toggle('done', d !== 0 && left === 0);
    button.setAttribute(
      'aria-label',
      d ? `${notesMode ? 'Note' : 'Enter'} ${d}, ${left} left` : 'Clear square',
    );
  });
  $('notes').setAttribute('aria-pressed', String(notesMode));
  $('pause').setAttribute('aria-pressed', String(paused));
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  $('paused').hidden = !paused;
  $('level').value = chosen;
  $('undo').disabled = undo.length === 0 || won;
  const left = placed[0];
  const parts = [`${left} to go`, `hints ${game.hints}`];
  if (autoCheck) parts.push(`mistakes ${game.mistakes}`);
  $('info').textContent = parts.join(' · ');
  $('status').textContent = message;
  $('status').classList.toggle('won', won);
  $('time').textContent = fmt(elapsed());
  renderStats();
}

function renderStats() {
  $('stats').replaceChildren(
    ...NAMES.map((name) => {
      const s = stats[name];
      const tr = document.createElement('tr');
      if (name === game.level) tr.className = 'now';
      const cols = [
        name,
        `${s.solved}/${s.played}`,
        s.best ? fmt(s.best) : '–',
        s.solved ? fmt(s.total / s.solved) : '–',
      ];
      for (const text of cols) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
}

function select(i) {
  sel = i;
  render();
}

function move(dr, dc) {
  const base = sel >= 0 ? sel : 0;
  select(((R[base] + dr + 9) % 9) * 9 + ((C[base] + dc + 9) % 9));
  cells[sel].focus();
}

// Every change records the cells it touched, so Undo can put them back.
function snapshot(list) {
  return list.map((i) => ({ i, e: game.entries[i], n: game.notes[i] }));
}

function commit(changes) {
  undo.push(changes);
  if (undo.length > 300) undo.shift();
  message = '';
  if (!game.started) {
    game.started = true;
    stats[game.level].played += 1;
    saveStats();
  }
  startClock();
  if (game.solution.every((s, i) => value(i) === s)) finish();
  saveGame(false);
  render();
}

function finish() {
  won = true;
  stopClock();
  const s = stats[game.level];
  const t = Math.round(game.time);
  s.solved += 1;
  s.total += t;
  let best = false;
  if (game.hints === 0 && (!s.best || t < s.best)) {
    s.best = t;
    best = true;
  }
  saveStats();
  message = `Solved in ${fmt(t)}${best ? ', a new best!' : game.hints ? ` with ${game.hints} hint${game.hints === 1 ? '' : 's'}` : ''}`;
}

function place(d) {
  if (!editable()) return;
  const i = sel;
  if (d === 0 && !game.entries[i] && !game.notes[i]) return;
  if (d !== 0 && game.entries[i] === d) return;
  const touched = [i];
  if (d) for (const p of PEERS[i]) if (game.notes[p] & (1 << d)) touched.push(p);
  const changes = snapshot(touched);
  game.entries[i] = d;
  game.notes[i] = 0;
  for (const p of touched.slice(1)) game.notes[p] &= ~(1 << d);
  checked.delete(i);
  game.hinted.delete(i);
  if (d && d !== game.solution[i]) game.mistakes += 1;
  commit(changes);
}

function toggleNote(d) {
  if (!editable() || game.entries[sel]) return;
  const changes = snapshot([sel]);
  game.notes[sel] ^= 1 << d;
  commit(changes);
}

function press(d) {
  if (notesMode && d) toggleNote(d);
  else place(d);
}

function hint() {
  if (won || paused) return;
  let target = -1;
  if (sel >= 0 && !game.puzzle[sel] && value(sel) !== game.solution[sel]) target = sel;
  else {
    let fewest = 10;
    for (let i = 0; i < 81; i += 1) {
      if (game.puzzle[i] || value(i) === game.solution[i]) continue;
      const n = game.entries[i] ? 0 : bitCount(candidates(i));
      if (n < fewest) {
        fewest = n;
        target = i;
      }
    }
  }
  if (target < 0) return;
  const d = game.solution[target];
  const touched = [target];
  for (const p of PEERS[target]) if (game.notes[p] & (1 << d)) touched.push(p);
  const changes = snapshot(touched);
  game.entries[target] = d;
  game.notes[target] = 0;
  for (const p of touched.slice(1)) game.notes[p] &= ~(1 << d);
  game.hints += 1;
  game.hinted.add(target);
  checked.delete(target);
  sel = target;
  commit(changes);
}

function fillNotes() {
  if (won || paused) return;
  const empty = [...Array(81).keys()].filter((i) => !value(i));
  if (empty.length === 0) return;
  const changes = snapshot(empty);
  for (const i of empty) game.notes[i] = candidates(i);
  commit(changes);
}

function undoLast() {
  if (won || paused) return;
  const changes = undo.pop();
  if (!changes) return;
  for (const c of changes) {
    game.entries[c.i] = c.e;
    game.notes[c.i] = c.n;
  }
  message = '';
  saveGame(false);
  render();
}

function check() {
  if (won || paused) return;
  checked = new Set();
  game.entries.forEach((d, i) => {
    if (d && d !== game.solution[i]) checked.add(i);
  });
  message = checked.size ? `${checked.size} wrong so far` : 'No mistakes so far';
  render();
}

function togglePause() {
  if (won || !game.started) return;
  paused = !paused;
  if (paused) stopClock();
  else startClock();
  saveGame(true);
  render();
}

function newGame(level) {
  if (game.started && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    message = 'Press New again to give up this puzzle';
    render();
    return;
  }
  newArmed = 0;
  stopClock();
  game = generate(level);
  chosen = level;
  sel = -1;
  won = false;
  paused = false;
  checked = new Set();
  undo = [];
  message = '';
  saveGame(false);
  render();
}

$('level').replaceChildren(
  ...NAMES.map((name) => {
    const option = document.createElement('option');
    option.textContent = name;
    return option;
  }),
);
$('level').addEventListener('change', (e) => {
  const level = e.target.value;
  if (game.started && !won) {
    chosen = level;
    message = `Press New to start a ${level} puzzle`;
    render();
    return;
  }
  newGame(level);
});
$('new').addEventListener('click', () => newGame(chosen));
$('notes').addEventListener('click', () => {
  notesMode = !notesMode;
  render();
});
$('undo').addEventListener('click', undoLast);
$('hint').addEventListener('click', hint);
$('check').addEventListener('click', check);
$('fill').addEventListener('click', fillNotes);
$('pause').addEventListener('click', togglePause);
$('board').addEventListener('click', () => {
  if (paused) togglePause();
});

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
document.addEventListener('keydown', (e) => {
  const target = /** @type {Element} */ (e.target);
  if (target.closest?.('select') || e.ctrlKey || e.metaKey || e.altKey) return;
  const onCell = target.classList?.contains('cell');
  const key = e.key.toLowerCase();
  if (onCell && ARROWS[e.key]) {
    const [dr, dc] = ARROWS[e.key];
    move(dr, dc);
  } else if (/^[1-9]$/.test(key)) press(Number(key));
  else if (['backspace', 'delete', '0', '.'].includes(key)) place(0);
  else if (key === 'n') {
    notesMode = !notesMode;
    render();
  } else if (key === 'u') undoLast();
  else if (key === 'h') hint();
  else if (key === 'p') togglePause();
  else return;
  e.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopClock();
    if (game.started && !won) saveGame(true);
  } else startClock();
});

function applyProps(p) {
  autoCheck = p.autoCheck === true;
  const level = String(p.difficulty);
  if (NAMES.includes(level) && level !== game.level && !game.started) newGame(level);
  else render();
}
dash.onProps(applyProps);
applyProps(dash.props);
