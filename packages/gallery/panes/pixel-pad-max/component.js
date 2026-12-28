// Pixel studio: up to 12 drawings of 16, 24 or 32 cells square with 16 colours, a fill bucket,
// mirror drawing and undo/redo. Each drawing is one dash.storage value: '.' or a hex digit a cell.
const SIZES = [16, 24, 32];
const MAX_DRAWINGS = 12;
const COLORS = [
  ['Black', '#1a1c1f'],
  ['Dark grey', '#5f6670'],
  ['Light grey', '#c3c8d0'],
  ['White', '#ffffff'],
  ['Red', '#e5484d'],
  ['Orange', '#f76b15'],
  ['Yellow', '#ffd60a'],
  ['Lime', '#c9f24d'],
  ['Green', '#30a46c'],
  ['Teal', '#12a594'],
  ['Sky', '#4cc3ff'],
  ['Blue', '#3e63dd'],
  ['Violet', '#8e4ec6'],
  ['Pink', '#e93d82'],
  ['Brown', '#8d5a3b'],
  ['Peach', '#ffc7a6'],
];
const $ = (id) => document.getElementById(id);
const grid = $('grid');
const stage = $('stage');
const strip = $('drawings');
const sizeSelect = /** @type {HTMLSelectElement} */ ($('size'));
const undoButton = /** @type {HTMLButtonElement} */ ($('undo'));
const redoButton = /** @type {HTMLButtonElement} */ ($('redo'));
const removeButton = /** @type {HTMLButtonElement} */ ($('remove'));
const addButton = /** @type {HTMLButtonElement} */ ($('add'));
const mirrorButton = $('mirror');

const blank = (n) => ({ n, px: '.'.repeat(n * n).split('') });
const valid = (d) =>
  d && SIZES.includes(d.n) && typeof d.px === 'string' && /^[.0-9a-f]*$/u.test(d.px)
    ? d.px.length === d.n * d.n
    : false;

/** @type {{ id: number, n: number, px: string[] }[]} */
let drawings = [];
let currentId = 0;
let metaStored = false;
try {
  /** @type {any} */
  const meta = await dash.storage.get('meta');
  const ids = Array.isArray(meta?.ids) ? meta.ids.filter(Number.isInteger) : [];
  metaStored = ids.length > 0;
  for (const id of ids.slice(0, MAX_DRAWINGS)) {
    /** @type {any} */
    const d = await dash.storage.get(`d${id}`);
    if (valid(d)) drawings.push({ id, n: d.n, px: d.px.split('') });
  }
  currentId = Number(meta?.current);
} catch (err) {
  dash.log('storage:', err?.code ?? err);
}
if (drawings.length === 0) drawings = [{ id: 1, ...blank(16) }];
if (!drawings.some((d) => d.id === currentId)) currentId = drawings[0].id;

let ink = '0';
let tool = 'pen';
let mirror = false;
let cursor = 0;
let painting = false;
let last = -1;
/** @type {HTMLElement[]} */
let cells = [];
/** Undo and redo snapshots per drawing, kept while the pane is open. */
const undoStacks = new Map();

const drawing = () => drawings.find((d) => d.id === currentId) ?? drawings[0];
const stacks = (id) => {
  if (!undoStacks.has(id)) undoStacks.set(id, { undo: [], redo: [] });
  return undoStacks.get(id);
};

// --- Saving: a second after the last change, and at most once every three seconds. ---
const dirty = new Set();
const gone = new Set();
let timer = 0;
let lastFlush = 0;
function save(key) {
  dirty.add(key);
  // The list of drawings is written with the first drawing, or a reload would not find it.
  if (!metaStored) dirty.add('meta');
  metaStored = true;
  clearTimeout(timer);
  timer = setTimeout(flush, Math.max(1000, lastFlush + 3000 - Date.now()));
}
function flush() {
  clearTimeout(timer);
  if (dirty.size === 0 && gone.size === 0) return;
  lastFlush = Date.now();
  const writes = [];
  for (const key of dirty) {
    if (key === 'meta') {
      writes.push(dash.storage.set('meta', { ids: drawings.map((d) => d.id), current: currentId }));
    } else {
      const d = drawings.find((x) => `d${x.id}` === key);
      if (d) writes.push(dash.storage.set(key, { n: d.n, px: d.px.join('') }));
    }
  }
  for (const key of gone) writes.push(dash.storage.remove(key));
  dirty.clear();
  gone.clear();
  Promise.all(writes).catch((err) => dash.log('not saved:', err?.code ?? err));
}
addEventListener('pagehide', flush);

// --- Drawing ---
function color(value) {
  return value === '.' ? '' : COLORS[parseInt(value, 16)][1];
}

function build() {
  const d = drawing();
  grid.style.gridTemplateColumns = `repeat(${d.n}, 1fr)`;
  grid.style.gridTemplateRows = `repeat(${d.n}, 1fr)`;
  grid.setAttribute(
    'aria-label',
    `Drawing grid, ${d.n} by ${d.n}. Draw with a pointer, or use the arrow keys and Space. Ctrl+Z undoes.`,
  );
  cells = d.px.map((value, i) => {
    const cell = document.createElement('span');
    cell.className = 'cell';
    cell.dataset.i = String(i);
    cell.style.background = color(value);
    return cell;
  });
  grid.replaceChildren(...cells);
  cursor = Math.min(cursor, cells.length - 1);
  sizeSelect.value = String(d.n);
  fit();
  updateButtons();
  thumbs();
}

function fit() {
  const side = Math.floor(Math.min(stage.clientWidth, stage.clientHeight));
  const px = side > 40 ? side : 240;
  grid.style.width = `${px}px`;
  grid.style.height = `${px}px`;
}

function set(i, value) {
  const d = drawing();
  if (i < 0 || i >= d.px.length || d.px[i] === value) return;
  d.px[i] = value;
  cells[i].style.background = color(value);
}

const mirrored = (i, n) => Math.floor(i / n) * n + (n - 1 - (i % n));

function apply(i) {
  const d = drawing();
  const value = tool === 'erase' ? '.' : ink;
  set(i, value);
  if (mirror) set(mirrored(i, d.n), value);
}

// Paints every cell on the straight line from a to b, so a fast stroke has no gaps.
function stroke(a, b) {
  const n = drawing().n;
  const [x0, y0, x1, y1] = [a % n, Math.floor(a / n), b % n, Math.floor(b / n)];
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let s = 1; s <= steps; s += 1) {
    const x = Math.round(x0 + ((x1 - x0) * s) / steps);
    const y = Math.round(y0 + ((y1 - y0) * s) / steps);
    apply(y * n + x);
  }
}

function fill(start) {
  const d = drawing();
  const value = tool === 'erase' ? '.' : ink;
  const from = d.px[start];
  if (from === value) return;
  const todo = [start];
  while (todo.length > 0) {
    const i = todo.pop();
    if (d.px[i] !== from) continue;
    set(i, value);
    const x = i % d.n;
    if (x > 0) todo.push(i - 1);
    if (x < d.n - 1) todo.push(i + 1);
    if (i >= d.n) todo.push(i - d.n);
    if (i + d.n < d.px.length) todo.push(i + d.n);
  }
}

function act(i) {
  if (tool === 'fill') {
    fill(i);
    if (mirror) fill(mirrored(i, drawing().n));
  } else apply(i);
}

// --- Undo and redo ---
function snapshot() {
  const d = drawing();
  const s = stacks(d.id);
  s.undo.push({ n: d.n, px: d.px.join('') });
  if (s.undo.length > 100) s.undo.shift();
  s.redo = [];
}

function changed() {
  const d = drawing();
  const s = stacks(d.id);
  // Drop a snapshot that changed nothing, such as a click on a cell of the same colour.
  const top = s.undo.at(-1);
  if (top && top.n === d.n && top.px === d.px.join('')) s.undo.pop();
  save(`d${d.id}`);
  updateButtons();
  thumbs();
}

function restore(from, to) {
  const d = drawing();
  const s = stacks(d.id);
  const snap = s[from].pop();
  if (!snap) return;
  s[to].push({ n: d.n, px: d.px.join('') });
  const resized = snap.n !== d.n;
  d.n = snap.n;
  d.px = snap.px.split('');
  if (resized) build();
  else d.px.forEach((value, i) => (cells[i].style.background = color(value)));
  save(`d${d.id}`);
  updateButtons();
  thumbs();
}
const undo = () => restore('undo', 'redo');
const redo = () => restore('redo', 'undo');

function updateButtons() {
  const s = stacks(drawing().id);
  undoButton.disabled = s.undo.length === 0;
  redoButton.disabled = s.redo.length === 0;
  removeButton.disabled = drawings.length < 2;
  addButton.disabled = drawings.length >= MAX_DRAWINGS;
}

// --- The strip of drawings, each a small canvas ---
function paintThumb(canvas, d) {
  canvas.width = d.n;
  canvas.height = d.n;
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return;
  ctx.clearRect(0, 0, d.n, d.n);
  d.px.forEach((value, i) => {
    if (value === '.') return;
    ctx.fillStyle = color(value);
    ctx.fillRect(i % d.n, Math.floor(i / d.n), 1, 1);
  });
}

function thumbs() {
  strip.replaceChildren(
    ...drawings.map((d, k) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `Drawing ${k + 1} of ${drawings.length}`);
      button.setAttribute('aria-pressed', String(d.id === currentId));
      const canvas = document.createElement('canvas');
      paintThumb(canvas, d);
      button.append(canvas);
      button.addEventListener('click', () => {
        if (d.id === currentId) return;
        currentId = d.id;
        save('meta');
        build();
      });
      return button;
    }),
  );
}

// --- Pointer and keyboard ---
function cellAt(e) {
  const under = /** @type {HTMLElement | null} */ (document.elementFromPoint(e.clientX, e.clientY));
  const i = Number(under?.dataset?.i);
  return under?.parentElement === grid && Number.isInteger(i) ? i : -1;
}

function moveCursor(i) {
  cells[cursor]?.classList.remove('cursor');
  cursor = i;
  cells[cursor]?.classList.add('cursor');
}

grid.addEventListener('pointerdown', (e) => {
  const i = cellAt(e);
  if (i < 0) return;
  snapshot();
  moveCursor(i);
  if (tool === 'fill') {
    act(i);
    changed();
    return;
  }
  painting = true;
  last = i;
  apply(i);
});
grid.addEventListener('pointermove', (e) => {
  if (!painting) return;
  const i = cellAt(e);
  if (i < 0 || i === last) return;
  stroke(last, i);
  last = i;
});
for (const end of ['pointerup', 'pointercancel']) {
  addEventListener(end, () => {
    if (!painting) return;
    painting = false;
    changed();
  });
}

grid.addEventListener('focus', () => moveCursor(cursor));
grid.addEventListener('keydown', (e) => {
  const n = drawing().n;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
    if (key === 'y' || e.shiftKey) redo();
    else undo();
    e.preventDefault();
    return;
  }
  const x = cursor % n;
  const y = Math.floor(cursor / n);
  const moves = {
    ArrowLeft: x > 0 ? cursor - 1 : cursor,
    ArrowRight: x < n - 1 ? cursor + 1 : cursor,
    ArrowUp: y > 0 ? cursor - n : cursor,
    ArrowDown: y < n - 1 ? cursor + n : cursor,
  };
  if (e.key in moves) moveCursor(moves[e.key]);
  else if (e.key === ' ' || e.key === 'Enter') {
    snapshot();
    act(cursor);
    changed();
  } else return;
  e.preventDefault();
});

// --- Controls ---
function selectTool(name) {
  tool = name;
  for (const b of document.querySelectorAll('[data-tool]')) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tool') === name));
  }
}
for (const button of document.querySelectorAll('[data-tool]')) {
  button.addEventListener('click', () => selectTool(button.getAttribute('data-tool') ?? 'pen'));
}

mirrorButton.addEventListener('click', () => {
  mirror = !mirror;
  mirrorButton.setAttribute('aria-pressed', String(mirror));
  grid.classList.toggle('mirror', mirror);
});
undoButton.addEventListener('click', undo);
redoButton.addEventListener('click', redo);

$('clear').addEventListener('click', () => {
  snapshot();
  const d = drawing();
  d.px.forEach((_, i) => set(i, '.'));
  changed();
});

// A new size keeps the drawing centred, cropping or padding its edges.
sizeSelect.addEventListener('change', () => {
  const d = drawing();
  const n = Number(sizeSelect.value);
  if (!SIZES.includes(n) || n === d.n) return;
  snapshot();
  const shift = Math.floor((n - d.n) / 2);
  const px = '.'.repeat(n * n).split('');
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const ox = x - shift;
      const oy = y - shift;
      if (ox >= 0 && oy >= 0 && ox < d.n && oy < d.n) px[y * n + x] = d.px[oy * d.n + ox];
    }
  }
  d.n = n;
  d.px = px;
  build();
  changed();
});

addButton.addEventListener('click', () => {
  if (drawings.length >= MAX_DRAWINGS) return;
  const id = Math.max(0, ...drawings.map((d) => d.id)) + 1;
  drawings.push({ id, ...blank(drawing().n) });
  currentId = id;
  gone.delete(`d${id}`);
  save(`d${id}`);
  save('meta');
  build();
});

removeButton.addEventListener('click', () => {
  if (drawings.length < 2) return;
  const at = drawings.findIndex((d) => d.id === currentId);
  const [removed] = drawings.splice(at, 1);
  undoStacks.delete(removed.id);
  dirty.delete(`d${removed.id}`);
  gone.add(`d${removed.id}`);
  currentId = drawings[Math.max(at - 1, 0)].id;
  save('meta');
  build();
});

const palette = $('palette');
COLORS.forEach(([name, hex], i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-pressed', String(i === 0));
  const swatch = document.createElement('span');
  swatch.style.background = hex;
  button.append(swatch);
  button.addEventListener('click', () => {
    ink = i.toString(16);
    if (tool === 'erase') selectTool('pen');
    for (const b of palette.children) b.setAttribute('aria-pressed', String(b === button));
  });
  palette.append(button);
});

dash.onResize(fit);
build();
