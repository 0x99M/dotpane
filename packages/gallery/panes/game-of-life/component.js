// Conway's Game of Life on a 40 by 30 board that wraps at the edges, drawn on a canvas. Nothing
// runs until Play; the board is kept in dash.storage as hex digits, one bit a cell.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const W = 40;
const H = 30;
const N = W * H;
const SPEEDS = { Slow: 3, Normal: 8, Fast: 20 };
const canvas = /** @type {HTMLCanvasElement} */ ($('board'));
const ctx = canvas.getContext?.('2d') ?? null; // null where there is no canvas, as in tests

const saved = await dash.storage.get('board').catch(() => undefined);
let cells = new Uint8Array(N);
let gen = 0;
let running = false;
let speed = 8;
let density = 0.25;
let timer;
let saveTimer;
let cursor = (H >> 1) * W + (W >> 1);
let showCursor = false;
let brush = 1;
let painting = false;
let geo = { size: 1, ox: 0, oy: 0, dpr: 1 };

function encode(c) {
  let s = '';
  for (let i = 0; i < N; i += 4)
    s += ((c[i] << 3) | (c[i + 1] << 2) | (c[i + 2] << 1) | c[i + 3]).toString(16);
  return s;
}

function decode(s) {
  const c = new Uint8Array(N);
  for (let i = 0; i < s.length; i += 1) {
    const v = parseInt(s[i], 16);
    for (let k = 0; k < 4; k += 1) c[i * 4 + k] = (v >> (3 - k)) & 1;
  }
  return c;
}

const population = () => cells.reduce((a, b) => a + b, 0);

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('board', { cells: encode(cells), gen })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// One generation: B3/S23, with the edges joined like a doughnut.
function step() {
  const next = new Uint8Array(N);
  for (let y = 0; y < H; y += 1) {
    const up = ((y + H - 1) % H) * W;
    const row = y * W;
    const down = ((y + 1) % H) * W;
    for (let x = 0; x < W; x += 1) {
      const l = (x + W - 1) % W;
      const r = (x + 1) % W;
      const n =
        cells[up + l] +
        cells[up + x] +
        cells[up + r] +
        cells[row + l] +
        cells[row + r] +
        cells[down + l] +
        cells[down + x] +
        cells[down + r];
      next[row + x] = n === 3 || (n === 2 && cells[row + x]) ? 1 : 0;
    }
  }
  const same = next.every((v, i) => v === cells[i]);
  cells = next;
  gen += 1;
  return same;
}

function color(name, fallback) {
  const v = getComputedStyle(canvas).getPropertyValue(name).trim();
  return v || fallback;
}

function fit() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const size = Math.max(1, Math.floor(Math.min(w / W, h / H)));
  geo = { size, ox: Math.floor((w - size * W) / 2), oy: Math.floor((h - size * H) / 2), dpr };
  draw();
}

function draw() {
  const pop = population();
  $('stats').textContent = `Generation ${gen} · ${pop} alive${running ? '' : ' · paused'}`;
  canvas.setAttribute(
    'aria-label',
    `Life board, ${W} by ${H} cells, ${pop} alive. Arrow keys move a cursor and Enter flips a cell.`,
  );
  if (!ctx) return;
  const { size, ox, oy } = geo;
  const gap = size >= 6 ? 1 : 0;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = color('--dash-surface', '#fff');
  ctx.fillRect(ox, oy, size * W, size * H);
  ctx.fillStyle = getComputedStyle(canvas).color || '#1a1c1f';
  for (let i = 0; i < N; i += 1)
    if (cells[i])
      ctx.fillRect(ox + (i % W) * size, oy + Math.floor(i / W) * size, size - gap, size - gap);
  if (showCursor) {
    const x = ox + (cursor % W) * size;
    const y = oy + Math.floor(cursor / W) * size;
    ctx.lineWidth = Math.max(2, geo.dpr * 2);
    ctx.strokeStyle = '#c9f24d';
    ctx.strokeRect(x - 1, y - 1, size + 1, size + 1);
  }
}

function setRunning(on) {
  running = on;
  clearTimeout(timer);
  $('play').textContent = on ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', String(on));
  if (on) timer = setTimeout(tick, 1000 / speed);
  else save();
  draw();
}

function tick() {
  if (!running) return;
  const same = step();
  const pop = population();
  if (pop === 0 || same) {
    setRunning(false);
    $('stats').textContent =
      `Generation ${gen} · ${pop === 0 ? 'everything died' : 'nothing changes any more'}`;
    return;
  }
  draw();
  timer = setTimeout(tick, 1000 / speed);
}

function stepOnce() {
  if (running) setRunning(false);
  step();
  draw();
  save();
}

function randomise() {
  cells = Uint8Array.from({ length: N }, () => (Math.random() < density ? 1 : 0));
  gen = 0;
  draw();
  save();
}

function cellAt(e) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) * geo.dpr - geo.ox) / geo.size);
  const y = Math.floor(((e.clientY - rect.top) * geo.dpr - geo.oy) / geo.size);
  return x >= 0 && x < W && y >= 0 && y < H ? y * W + x : -1;
}

function paint(i) {
  if (cells[i] === brush) return;
  cells[i] = brush;
  draw();
  if (!running) save();
}

canvas.addEventListener('pointerdown', (e) => {
  const i = cellAt(e);
  if (i < 0) return;
  painting = true;
  brush = cells[i] ? 0 : 1;
  cursor = i;
  paint(i);
});
canvas.addEventListener('pointermove', (e) => {
  const i = cellAt(e);
  if (painting && i >= 0) paint(i);
});
for (const end of ['pointerup', 'pointercancel', 'pointerleave'])
  canvas.addEventListener(end, () => (painting = false));
canvas.addEventListener('focus', () => {
  showCursor = true;
  draw();
});
canvas.addEventListener('blur', () => {
  showCursor = false;
  draw();
});
canvas.addEventListener('keydown', (e) => {
  const x = cursor % W;
  const y = Math.floor(cursor / W);
  const moves = {
    ArrowLeft: y * W + ((x + W - 1) % W),
    ArrowRight: y * W + ((x + 1) % W),
    ArrowUp: ((y + H - 1) % H) * W + x,
    ArrowDown: ((y + 1) % H) * W + x,
  };
  if (e.key in moves) {
    e.preventDefault();
    e.stopPropagation();
    cursor = moves[e.key];
    draw();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    brush = cells[cursor] ? 0 : 1;
    paint(cursor);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const onButton = /** @type {Element} */ (e.target).closest?.('button');
  if (e.key === ' ' && !onButton) {
    e.preventDefault();
    setRunning(!running);
  } else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') stepOnce();
});

$('play').addEventListener('click', () => setRunning(!running));
$('step').addEventListener('click', stepOnce);
$('random').addEventListener('click', randomise);
$('clear').addEventListener('click', () => {
  setRunning(false);
  cells = new Uint8Array(N);
  gen = 0;
  draw();
  save();
});

function applyProps(props) {
  speed = SPEEDS[String(props.speed)] ?? 8;
  const d = Number(props.density);
  density = Number.isFinite(d) ? Math.min(Math.max(d, 5), 60) / 100 : 0.25;
  if (running) setRunning(true);
}

const valid = typeof saved === 'object' && saved !== null && 'cells' in saved;
const board = /** @type {any} */ (saved);
applyProps(dash.props);
dash.onProps(applyProps);
if (
  valid &&
  typeof board.cells === 'string' &&
  /^[0-9a-f]+$/.test(board.cells) &&
  board.cells.length === N / 4
) {
  cells = decode(board.cells);
  gen = Number.isInteger(board.gen) && board.gen >= 0 ? board.gen : 0;
} else cells = Uint8Array.from({ length: N }, () => (Math.random() < density ? 1 : 0));
dash.onResize(fit);
window.addEventListener('resize', fit);
fit();
