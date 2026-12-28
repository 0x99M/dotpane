// Picture logic puzzles from 5×5 to 15×15, made in the pane and kept only when the clues lead to
// the picture one line at a time (one solution, no guessing). Undo, hints, auto-cross, a timer,
// a live preview and your best and average times per size, kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = [5, 8, 10, 12, 15];
const STYLES = ['Mirrored', 'Shapes', 'Random'];
const nat = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

// Every way to lay the clue's blocks along a line that agrees with `known` (-1 unknown, 0 empty,
// 1 filled). Returns, per cell, 1 or 0 when all the ways agree and -1 when they don't, or null
// when no way fits.
function solveLine(known, clue) {
  const n = known.length;
  const k = clue.length;
  const memo = new Int8Array((n + 2) * (k + 1)).fill(-1);
  const place = (i, j) => {
    const end = i + clue[j];
    if (end > n) return false;
    for (let x = i; x < end; x += 1) if (known[x] === 0) return false;
    return end === n || known[end] !== 1;
  };
  const fits = (i, j) => {
    if (i >= n) return j === k;
    const key = i * (k + 1) + j;
    if (memo[key] < 0)
      memo[key] =
        (known[i] !== 1 && fits(i + 1, j)) || (j < k && place(i, j) && fits(i + clue[j] + 1, j + 1))
          ? 1
          : 0;
    return memo[key] === 1;
  };
  if (!fits(0, 0)) return null;
  const fill = new Uint8Array(n);
  const empty = new Uint8Array(n);
  const seen = new Uint8Array((n + 2) * (k + 1));
  const todo = [0];
  seen[0] = 1;
  const visit = (i, j) => {
    const key = i * (k + 1) + j;
    if (i < n && !seen[key]) {
      seen[key] = 1;
      todo.push(key);
    }
  };
  while (todo.length) {
    const key = todo.pop();
    const i = Math.floor(key / (k + 1));
    const j = key % (k + 1);
    if (known[i] !== 1 && fits(i + 1, j)) {
      empty[i] = 1;
      visit(i + 1, j);
    }
    if (j < k && place(i, j) && fits(i + clue[j] + 1, j + 1)) {
      const end = i + clue[j];
      for (let x = i; x < end; x += 1) fill[x] = 1;
      if (end < n) empty[end] = 1;
      visit(end + 1, j + 1);
    }
  }
  return Array.from(fill, (f, i) => (f && !empty[i] ? 1 : empty[i] && !f ? 0 : -1));
}

const cluesOf = (line) => {
  const out = [];
  let run = 0;
  for (const v of line) {
    if (v === 1) run += 1;
    else if (run) {
      out.push(run);
      run = 0;
    }
  }
  if (run) out.push(run);
  return out;
};

let N = 10;
const rowIdx = (r) => Array.from({ length: N }, (_, c) => r * N + c);
const colIdx = (c) => Array.from({ length: N }, (_, r) => r * N + c);
const lines = () => [
  ...[...Array(N).keys()].map((r) => rowIdx(r)),
  ...[...Array(N).keys()].map((c) => colIdx(c)),
];
const cluesFor = (sol) => lines().map((idx) => cluesOf(idx.map((i) => sol[i])));

// True when the clues alone settle every square, line by line.
function lineSolvable(clues) {
  const g = new Array(N * N).fill(-1);
  const all = lines();
  let changed = true;
  while (changed) {
    changed = false;
    for (let l = 0; l < all.length; l += 1) {
      const res = solveLine(
        all[l].map((i) => g[i]),
        clues[l],
      );
      if (!res) return false;
      res.forEach((v, k) => {
        if (v >= 0 && g[all[l][k]] < 0) {
          g[all[l][k]] = v;
          changed = true;
        }
      });
    }
  }
  return !g.includes(-1);
}

function picture(style, attempt) {
  const sol = new Array(N * N).fill(0);
  if (style === 'Shapes') {
    const d = 0.5 + Math.min(0.15, attempt * 0.001);
    const raw = sol.map(() => (Math.random() < d ? 1 : 0));
    for (let r = 0; r < N; r += 1)
      for (let c = 0; c < N; c += 1) {
        let on = 0;
        for (let dr = -1; dr <= 1; dr += 1)
          for (let dc = -1; dc <= 1; dc += 1) {
            const rr = r + dr;
            const cc = c + dc;
            if (rr >= 0 && rr < N && cc >= 0 && cc < N) on += raw[rr * N + cc];
            else on += 0.5;
          }
        sol[r * N + c] = on >= 4.5 ? 1 : 0;
      }
    return sol;
  }
  const d = 0.56 + Math.min(0.2, attempt * 0.002);
  for (let r = 0; r < N; r += 1)
    for (let c = 0; c < N; c += 1) {
      if (style === 'Mirrored' && c >= Math.ceil(N / 2)) sol[r * N + c] = sol[r * N + (N - 1 - c)];
      else sol[r * N + c] = Math.random() < d ? 1 : 0;
    }
  return sol;
}

function generate(style) {
  const tries = [
    [style, 500],
    ['Random', 3000],
  ];
  for (const [s, count] of tries)
    for (let a = 0; a < count; a += 1) {
      const sol = picture(s, a);
      const share = sol.filter(Boolean).length / sol.length;
      if (share < 0.3 || share > 0.85) continue;
      if (lineSolvable(cluesFor(sol))) return sol;
    }
  return new Array(N * N).fill(1);
}

// A saved puzzle: its size, the picture and the marks as strings of digits, the time and hints.
function restore(v) {
  if (!SIZES.includes(v?.n)) return null;
  const cells = v.n * v.n;
  const s = typeof v.s === 'string' && new RegExp(`^[01]{${cells}}$`).test(v.s) ? v.s : null;
  const m = typeof v.m === 'string' && new RegExp(`^[012]{${cells}}$`).test(v.m) ? v.m : null;
  if (!s || !m) return null;
  return {
    n: v.n,
    sol: [...s].map(Number),
    marks: [...m].map(Number),
    ms: nat(v.ms),
    hints: nat(v.hints),
  };
}

const propSize = () => {
  const n = Number(String(dash.props.size ?? '').split('×')[0]);
  return SIZES.includes(n) ? n : 10;
};
const propStyle = () => {
  const s = String(dash.props.style ?? '');
  return STYLES.includes(s) ? s : 'Mirrored';
};
const savedStats = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
const stats = {};
for (const n of SIZES)
  stats[n] = {
    solved: nat(savedStats?.[n]?.solved),
    best: nat(savedStats?.[n]?.best),
    total: nat(savedStats?.[n]?.total),
  };

let nextN = propSize();
let game = restore(await dash.storage.get('game').catch(() => undefined));
if (game) {
  N = game.n;
  nextN = N;
} else {
  N = nextN;
  game = { n: N, sol: generate(propStyle()), marks: new Array(N * N).fill(0), ms: 0, hints: 0 };
}
let clues = [];
let mode = 'fill';
let wrong = new Set();
let won = false;
let note = '';
let newArmed = 0;
let resetArmed = 0;
let focus = 0;
let flash = -1;
let paint = null; // { from, to } while a stroke is drawn
let stroke = null; // [index, mark before] pairs of the stroke being drawn
let undo = [];
let since = null;

const started = () => game.ms > 0 || since !== null || game.marks.some(Boolean);
const elapsed = () => game.ms + (since === null ? 0 : performance.now() - since);
function clock() {
  const run = started() && !won && !document.hidden;
  if (run && since === null) since = performance.now();
  if (!run && since !== null) {
    game.ms = Math.round(elapsed());
    since = null;
  }
}
const mmss = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const done = won
      ? dash.storage.remove('game')
      : dash.storage.set('game', {
          n: N,
          s: game.sol.join(''),
          m: game.marks.join(''),
          ms: Math.round(elapsed()),
          hints: game.hints,
        });
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}
const saveStats = () =>
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));

// ---- the board ----
const board = $('board');
const wrap = $('wrap');
let cells = [];
let clueEls = [];

function clueEl(cls, clue, label) {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-label', label);
  for (const n of clue.length ? clue : [0]) {
    const span = document.createElement('span');
    span.textContent = String(n);
    el.append(span);
  }
  return el;
}

function build() {
  clues = cluesFor(game.sol);
  const corner = document.createElement('div');
  corner.className = 'corner';
  clueEls = clues.map((clue, l) =>
    l < N
      ? clueEl('clue row', clue, `Row ${l + 1}: ${clue.join(' ') || '0'}`)
      : clueEl('clue col', clue, `Column ${l - N + 1}: ${clue.join(' ') || '0'}`),
  );
  cells = [];
  /** @type {HTMLElement[]} */
  const kids = [corner, ...clueEls.slice(N)];
  for (let r = 0; r < N; r += 1) {
    kids.push(clueEls[r]);
    for (let c = 0; c < N; c += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.i = String(r * N + c);
      cells.push(cell);
      kids.push(cell);
    }
  }
  board.replaceChildren(...kids);
  board.setAttribute('aria-label', `Picture grid, ${N} by ${N}`);
  layout();
}

function layout() {
  const longestRow = Math.max(1, ...clues.slice(0, N).map((c) => c.length));
  const longestCol = Math.max(1, ...clues.slice(N).map((c) => c.length));
  const a = longestRow * 0.62 + 0.4;
  const b = longestCol * 0.7 + 0.3;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  const cs = w > 0 && h > 0 ? Math.max(8, Math.floor(Math.min(w / (N + a), h / (N + b)))) : 22;
  board.style.gridTemplateColumns = `${Math.ceil(a * cs)}px repeat(${N}, ${cs}px)`;
  board.style.gridTemplateRows = `${Math.ceil(b * cs)}px repeat(${N}, ${cs}px)`;
  board.style.fontSize = `${Math.max(8, Math.min(15, cs * 0.55)).toFixed(1)}px`;
}

const lineDone = (idx, clue) =>
  cluesOf(idx.map((i) => (game.marks[i] === 1 ? 1 : 0))).join() === clue.join();

function renderPreview() {
  const svg = $('preview');
  svg.setAttribute('viewBox', `0 0 ${N} ${N}`);
  let d = '';
  game.marks.forEach((m, i) => {
    if (m === 1) d += `M${i % N} ${Math.floor(i / N)}h1v1h-1z`;
  });
  $('preview-ink').setAttribute('d', d);
  $('preview-bg').setAttribute('width', String(N));
  $('preview-bg').setAttribute('height', String(N));
}

function renderStats() {
  $('stats').replaceChildren(
    ...SIZES.map((n) => {
      const s = stats[n];
      const tr = document.createElement('tr');
      if (n === N) tr.className = 'now';
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = `${n}×${n}`;
      const cellsText = [
        String(s.solved),
        s.best ? mmss(s.best) : '–',
        s.solved ? mmss(s.total / s.solved) : '–',
      ];
      tr.append(
        th,
        ...cellsText.map((t) => {
          const td = document.createElement('td');
          td.textContent = t;
          return td;
        }),
      );
      return tr;
    }),
  );
}

function renderMeta() {
  $('meta').textContent =
    `${mmss(elapsed())}${game.hints ? ` · ${game.hints} hint${game.hints === 1 ? '' : 's'}` : ''}`;
}

function render() {
  cells.forEach((cell, i) => {
    const m = game.marks[i];
    const r = Math.floor(i / N);
    const c = i % N;
    cell.className = 'cell';
    if (m === 1) cell.classList.add('f');
    if (m === 2) cell.classList.add('x');
    if (c % 5 === 4 || c === N - 1) cell.classList.add('b5r');
    if (r % 5 === 4 || r === N - 1) cell.classList.add('b5b');
    if (c === 0) cell.classList.add('bl');
    if (r === 0) cell.classList.add('bt');
    if (wrong.has(i)) cell.classList.add('wrong');
    if (i === flash) cell.classList.add('flash');
    cell.tabIndex = i === focus ? 0 : -1;
    cell.textContent = m === 2 && !won ? '×' : '';
    cell.setAttribute(
      'aria-label',
      `Row ${r + 1}, column ${c + 1}: ${m === 1 ? 'filled' : m === 2 ? 'crossed' : 'empty'}`,
    );
  });
  const all = lines();
  clueEls.forEach((el, l) => el.classList.toggle('done', lineDone(all[l], clues[l])));
  board.classList.toggle('won', won);
  $('fill').setAttribute('aria-pressed', String(mode === 'fill'));
  $('cross').setAttribute('aria-pressed', String(mode === 'cross'));
  $('undo').disabled = won || !undo.length;
  $('hint').disabled = won;
  $('check').disabled = won;
  $('size').value = String(nextN);
  const status = $('status');
  status.classList.toggle('won', won);
  const need = game.sol.filter(Boolean).length;
  const filled = game.marks.filter((m) => m === 1).length;
  if (won)
    status.textContent = `Solved in ${mmss(game.ms)}${game.hints ? ` with ${game.hints} hint${game.hints === 1 ? '' : 's'}` : ''}!`;
  else if (note) status.textContent = note;
  else if (wrong.size) status.textContent = `${wrong.size} wrong · ${filled} of ${need} filled`;
  else status.textContent = `${filled} of ${need} filled`;
  renderMeta();
  renderPreview();
  renderStats();
}

function set(i, to) {
  if (game.marks[i] === to) return;
  stroke?.push([i, game.marks[i]]);
  game.marks[i] = to;
  wrong.delete(i);
}

// Once a line's filled runs match its numbers, the rest of it is crossed out.
function autoCross(changed) {
  if (dash.props.autoCross === false) return;
  const touched = new Set();
  for (const [i] of changed) {
    touched.add(Math.floor(i / N));
    touched.add(N + (i % N));
  }
  const all = lines();
  for (const l of touched)
    if (lineDone(all[l], clues[l])) for (const i of all[l]) if (game.marks[i] === 0) set(i, 2);
}

function beginStroke() {
  stroke = [];
  flash = -1;
  note = '';
}

function endStroke() {
  if (!stroke) return;
  if (stroke.length) {
    if (stroke.some(([i]) => game.marks[i] === 1)) autoCross(stroke.slice());
    undo.push(stroke);
    if (undo.length > 300) undo.shift();
  }
  stroke = null;
  settle();
}

function settle() {
  clock();
  if (game.sol.every((s, i) => (game.marks[i] === 1) === (s === 1))) {
    clock();
    game.ms = Math.round(elapsed());
    since = null;
    won = true;
    const s = stats[N];
    s.solved += 1;
    s.total += game.ms;
    if (!game.hints && (!s.best || game.ms < s.best)) s.best = game.ms;
    saveStats();
  }
  save();
  render();
}

const cellAt = (target) => /** @type {HTMLElement | null} */ (target?.closest?.('.cell') ?? null);

board.addEventListener('pointerdown', (e) => {
  const cell = cellAt(/** @type {Element} */ (e.target));
  if (!cell || won) return;
  e.preventDefault();
  const i = Number(cell.dataset.i);
  const want = mode === 'cross' || e.button === 2 ? 2 : 1;
  const from = game.marks[i];
  paint = { from, to: from === want ? 0 : want };
  focus = i;
  beginStroke();
  set(i, paint.to);
  if (cell.hasPointerCapture?.(e.pointerId)) cell.releasePointerCapture(e.pointerId);
  clock();
  render();
});
board.addEventListener('pointermove', (e) => {
  if (!paint) return;
  const cell = cellAt(document.elementFromPoint?.(e.clientX, e.clientY));
  if (!cell) return;
  const i = Number(cell.dataset.i);
  if (game.marks[i] !== paint.from) return;
  set(i, paint.to);
  render();
});
const stopPaint = () => {
  if (!paint) return;
  paint = null;
  endStroke();
};
document.addEventListener('pointerup', stopPaint);
document.addEventListener('pointercancel', stopPaint);
board.addEventListener('contextmenu', (e) => e.preventDefault());

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
board.addEventListener('keydown', (e) => {
  const cell = cellAt(/** @type {Element} */ (e.target));
  if (!cell) return;
  const i = Number(cell.dataset.i);
  if (ARROWS[e.key]) {
    e.preventDefault();
    const [dr, dc] = ARROWS[e.key];
    focus = ((Math.floor(i / N) + dr + N) % N) * N + (((i % N) + dc + N) % N);
    render();
    cells[focus].focus();
  } else if (!won && [' ', 'Enter', 'x', 'X'].includes(e.key)) {
    e.preventDefault();
    const want = e.key === 'x' || e.key === 'X' || mode === 'cross' ? 2 : 1;
    focus = i;
    beginStroke();
    set(i, game.marks[i] === want ? 0 : want);
    endStroke();
  }
});

function takeBack() {
  if (won || !undo.length) return;
  const last = undo.pop();
  for (let k = last.length - 1; k >= 0; k -= 1) game.marks[last[k][0]] = last[k][1];
  wrong = new Set();
  flash = -1;
  note = 'Stroke taken back';
  save();
  render();
}

// A hint clears a wrong square first; otherwise it fills in one square that a single row or
// column already settles, given the correct marks so far.
function showHint() {
  if (won) return;
  game.hints += 1;
  beginStroke();
  const bad = game.marks.findIndex((m, i) => (m === 1 && !game.sol[i]) || (m === 2 && game.sol[i]));
  if (bad >= 0) {
    set(bad, 0);
    flash = bad;
    note = 'That square was wrong, so it is cleared';
  } else {
    const all = lines();
    let found = -1;
    for (let l = 0; l < all.length && found < 0; l += 1) {
      const known = all[l].map((i) => (game.marks[i] === 1 ? 1 : game.marks[i] === 2 ? 0 : -1));
      const res = solveLine(known, clues[l]) ?? [];
      const k = res.findIndex((v, x) => v >= 0 && known[x] < 0);
      if (k >= 0) {
        found = all[l][k];
        note = `${l < N ? `Row ${l + 1}` : `Column ${l - N + 1}`} settles this square`;
      }
    }
    if (found < 0) {
      found = game.marks.findIndex((m) => m === 0);
      note = 'Here is one square';
    }
    if (found >= 0) {
      set(found, game.sol[found] ? 1 : 2);
      flash = found;
      focus = found;
    }
  }
  endStroke();
}

function check() {
  if (won) return;
  wrong = new Set();
  game.marks.forEach((m, i) => {
    if ((m === 1 && !game.sol[i]) || (m === 2 && game.sol[i])) wrong.add(i);
  });
  note = wrong.size ? '' : 'No mistakes so far';
  render();
}

function fresh(n) {
  N = n;
  nextN = n;
  game = { n, sol: generate(propStyle()), marks: new Array(n * n).fill(0), ms: 0, hints: 0 };
  wrong = new Set();
  undo = [];
  won = false;
  since = null;
  focus = 0;
  flash = -1;
  note = '';
  build();
  save();
  render();
}

function newGame() {
  if (started() && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    note = 'Press New again to start over';
    render();
    return;
  }
  newArmed = 0;
  fresh(nextN);
}

function setSize(n) {
  if (!started() || won) fresh(n);
  else {
    nextN = n;
    note = `${n}×${n} starts with the next puzzle`;
    render();
  }
}

$('size').replaceChildren(
  ...SIZES.map((n) => {
    const o = document.createElement('option');
    o.value = String(n);
    o.textContent = `${n}×${n}`;
    return o;
  }),
);
$('size').addEventListener('change', () => {
  const n = Number($('size').value);
  if (SIZES.includes(n)) setSize(n);
});
$('fill').addEventListener('click', () => {
  mode = 'fill';
  render();
});
$('cross').addEventListener('click', () => {
  mode = 'cross';
  render();
});
$('undo').addEventListener('click', takeBack);
$('hint').addEventListener('click', showHint);
$('check').addEventListener('click', check);
$('new').addEventListener('click', newGame);
$('reset').addEventListener('click', () => {
  if (Date.now() > resetArmed) {
    resetArmed = Date.now() + 3000;
    $('reset').textContent = 'Press again to clear';
    return;
  }
  resetArmed = 0;
  $('reset').textContent = 'Clear record';
  for (const n of SIZES) stats[n] = { solved: 0, best: 0, total: 0 };
  saveStats();
  render();
});
document.addEventListener('keydown', (e) => {
  if (/** @type {Element} */ (e.target).tagName === 'SELECT') return;
  if (e.key === 'u' || e.key === 'U' || ((e.ctrlKey || e.metaKey) && e.key === 'z')) {
    e.preventDefault();
    takeBack();
  } else if (e.key === 'h' || e.key === 'H') showHint();
});
document.addEventListener('visibilitychange', () => {
  clock();
  renderMeta();
});
const tick = () => {
  if (since !== null) renderMeta();
  setTimeout(tick, 1000);
};
tick();
dash.onProps(() => {
  const n = propSize();
  if (n !== nextN) setSize(n);
  else render();
});
if (typeof ResizeObserver === 'function') new ResizeObserver(() => layout()).observe(wrap);
dash.onResize(() => layout());
build();
clock();
render();
