// A Game of Life workbench on a canvas: four rules, boards up to 160 by 100, wrap or hard edges,
// a library of classic patterns to stamp, draw and erase tools, a population chart, and one saved
// board in dash.storage. Nothing runs until Play.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = ['48×32', '72×48', '108×72', '160×100'];
const RULES = ['Life B3/S23', 'HighLife B36/S23', 'Day & Night B3678/S34678', 'Seeds B2/S'];
// Run-length encoded: b dead, o alive, $ new row, a number repeats what follows.
const PATTERNS = [
  [
    'Gosper glider gun',
    '24bo$22bobo$12b2o6b2o12b2o$11bo3bo4b2o12b2o$2o8bo5bo3b2o$2o8bo3bob2o4bobo$10bo5bo7bo$11bo3bo$12b2o!',
  ],
  ['Glider', 'bo$2bo$3o!'],
  ['Lightweight spaceship', 'bo2bo$o$o3bo$4o!'],
  ['Middleweight spaceship', '3bo$bo3bo$o$o4bo$5o!'],
  ['Blinker', '3o!'],
  ['Toad', 'b3o$3o!'],
  ['Beacon', '2o$o$3bo$2b2o!'],
  [
    'Pulsar',
    '2b3o3b3o2$o4bobo4bo$o4bobo4bo$o4bobo4bo$2b3o3b3o2$2b3o3b3o$o4bobo4bo$o4bobo4bo$o4bobo4bo2$2b3o3b3o!',
  ],
  ['Pentadecathlon', '2bo4bo$2ob4ob2o$2bo4bo!'],
  ['R-pentomino', 'b2o$2o$bo!'],
  ['Acorn', 'bo$3bo$2o2b3o!'],
  ['Diehard', '6bo$2o$bo3b3o!'],
];
const canvas = /** @type {HTMLCanvasElement} */ ($('board'));
const ctx = canvas.getContext?.('2d') ?? null; // null where there is no canvas, as in tests

let W = 72;
let H = 48;
let N = W * H;
let cells = new Uint8Array(N);
let before = null; // the board one step back, to notice a two-step blink
let born = 0; // bit n set: an empty cell with n neighbours is born
let lives = 0; // bit n set: a live cell with n neighbours survives
let wrap = false;
let speed = 12;
let gen = 0;
let peak = 0;
let history = [];
let running = false;
let tool = 'draw';
let rotation = 0;
let hover = -1;
let cursor = 0;
let showCursor = false;
let painting = false;
let brush = 1;
let timer;
let geo = { size: 1, ox: 0, oy: 0, dpr: 1 };

function parseRule(label) {
  const m = /B(\d*)\/S(\d*)/.exec(label);
  const mask = (digits) => [...digits].reduce((a, d) => a | (1 << Number(d)), 0);
  born = m ? mask(m[1]) : 8;
  lives = m ? mask(m[2]) : 12;
}

function parseRle(rle) {
  const out = [];
  let x = 0;
  let y = 0;
  let n = '';
  for (const ch of rle) {
    if (ch >= '0' && ch <= '9') {
      n += ch;
      continue;
    }
    const k = n === '' ? 1 : Number(n);
    n = '';
    if (ch === 'b') x += k;
    else if (ch === 'o') {
      for (let i = 0; i < k; i += 1) out.push([x + i, y]);
      x += k;
    } else if (ch === '$') {
      y += k;
      x = 0;
    } else if (ch === '!') break;
  }
  return out;
}

// The chosen pattern's cells, turned a quarter `rotation` times, with its corner at 0, 0.
function shape() {
  const entry = PATTERNS.find(([name]) => name === $('pattern').value) ?? PATTERNS[0];
  let pts = parseRle(entry[1]);
  for (let r = 0; r < rotation; r += 1) pts = pts.map(([x, y]) => [-y, x]);
  const minX = Math.min(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  return pts.map(([x, y]) => [x - minX, y - minY]);
}

// Board cells the pattern covers when centred on cell i; off-board cells wrap or drop.
function footprint(i) {
  const pts = shape();
  const w = Math.max(...pts.map((p) => p[0])) + 1;
  const h = Math.max(...pts.map((p) => p[1])) + 1;
  const x0 = (i % W) - (w >> 1);
  const y0 = Math.floor(i / W) - (h >> 1);
  const out = [];
  for (const [px, py] of pts) {
    let x = x0 + px;
    let y = y0 + py;
    if (wrap) {
      x = (x + W) % W;
      y = (y + H) % H;
    } else if (x < 0 || x >= W || y < 0 || y >= H) continue;
    out.push(y * W + x);
  }
  return out;
}

const count = () => cells.reduce((a, b) => a + b, 0);
const same = (a, b) => a !== null && a.length === b.length && a.every((v, i) => v === b[i]);

function edited() {
  before = null;
  const pop = count();
  peak = Math.max(peak, pop);
  draw();
}

function step() {
  const next = new Uint8Array(N);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          let xx = x + dx;
          let yy = y + dy;
          if (wrap) {
            xx = (xx + W) % W;
            yy = (yy + H) % H;
          } else if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue;
          n += cells[yy * W + xx];
        }
      const i = y * W + x;
      next[i] = ((cells[i] ? lives : born) >> n) & 1;
    }
  }
  const still = same(cells, next);
  const blink = !still && same(before, next);
  before = cells;
  cells = next;
  gen += 1;
  const pop = count();
  peak = Math.max(peak, pop);
  history.push(pop);
  if (history.length > 200) history.shift();
  return { still, blink, pop };
}

function color(name, fallback) {
  return getComputedStyle(canvas).getPropertyValue(name).trim() || fallback;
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

function drawStats() {
  const pop = count();
  $('gen').textContent = String(gen);
  $('pop').textContent = String(pop);
  $('peak').textContent = String(peak);
  const top = Math.max(1, ...history);
  const pts = history.map((v, i) => {
    const x = history.length > 1 ? (i / (history.length - 1)) * 200 : 0;
    return `${x.toFixed(1)},${(38 - (v / top) * 36).toFixed(1)}`;
  });
  $('line').setAttribute('points', history.length > 1 ? pts.join(' ') : '');
  $('chart').setAttribute(
    'aria-label',
    `Population over the last ${history.length} generations, highest ${history.length ? top : 0}`,
  );
  canvas.setAttribute(
    'aria-label',
    `Life board, ${W} by ${H} cells, ${pop} alive. Arrow keys move a cursor, Enter uses the ${tool} tool.`,
  );
}

function draw() {
  drawStats();
  if (!ctx) return;
  const { size, ox, oy } = geo;
  const gap = size >= 6 ? 1 : 0;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = color('--dash-surface', '#fff');
  ctx.fillRect(ox, oy, size * W, size * H);
  const at = (i, inset = gap) =>
    ctx.fillRect(ox + (i % W) * size, oy + Math.floor(i / W) * size, size - inset, size - inset);
  ctx.fillStyle = getComputedStyle(canvas).color || '#1a1c1f';
  for (let i = 0; i < N; i += 1) if (cells[i]) at(i);
  const spot = hover >= 0 ? hover : showCursor ? cursor : -1;
  if (tool === 'stamp' && spot >= 0) {
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#c9f24d';
    for (const i of footprint(spot)) at(i);
    ctx.globalAlpha = 1;
  }
  if (showCursor) {
    ctx.lineWidth = Math.max(2, geo.dpr * 2);
    ctx.strokeStyle = '#c9f24d';
    ctx.strokeRect(
      ox + (cursor % W) * size - 1,
      oy + Math.floor(cursor / W) * size - 1,
      size + 1,
      size + 1,
    );
  }
}

function note(text) {
  $('note').textContent = text;
}

function setRunning(on) {
  running = on;
  clearTimeout(timer);
  $('play').textContent = on ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', String(on));
  note(on ? 'Running. Space pauses.' : 'Paused.');
  if (on) timer = setTimeout(tick, 1000 / speed);
}

function tick() {
  if (!running) return;
  const { still, blink, pop } = step();
  draw();
  let why = '';
  if (pop === 0) why = 'Everything died.';
  else if (still) why = 'Settled: nothing changes any more.';
  else if (blink) why = 'Settled into a two-step blink.';
  if (why) {
    setRunning(false);
    note(why);
  } else timer = setTimeout(tick, 1000 / speed);
}

function stepOnce() {
  if (running) setRunning(false);
  step();
  draw();
}

function resetCounters() {
  gen = 0;
  before = null;
  history = [];
  peak = count();
}

// A new size keeps the board's middle, cropping or padding around it.
function resize(size) {
  const [w2, h2] = size.split('×').map(Number);
  if (w2 === W && h2 === H) return;
  const next = new Uint8Array(w2 * h2);
  const dx = (w2 - W) >> 1;
  const dy = (h2 - H) >> 1;
  for (let i = 0; i < N; i += 1) {
    const x = (i % W) + dx;
    const y = Math.floor(i / W) + dy;
    if (cells[i] && x >= 0 && x < w2 && y >= 0 && y < h2) next[y * w2 + x] = 1;
  }
  W = w2;
  H = h2;
  N = W * H;
  cells = next;
  cursor = (H >> 1) * W + (W >> 1);
  hover = -1;
  before = null;
  fit();
}

function stampAt(i) {
  for (const j of footprint(i)) cells[j] = 1;
  edited();
}

function useTool(i) {
  if (tool === 'stamp') stampAt(i);
  else {
    cells[i] = tool === 'draw' ? (cells[i] ? 0 : 1) : 0;
    edited();
  }
}

function setTool(name) {
  tool = name;
  for (const b of document.querySelectorAll('[data-tool]')) {
    const on = b.getAttribute('data-tool') === name;
    b.setAttribute('aria-checked', String(on));
    /** @type {HTMLElement} */ (b).tabIndex = on ? 0 : -1;
  }
  if (name === 'stamp') note(`Click to stamp the ${$('pattern').value}. R turns it.`);
  draw();
}

function cellAt(e) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) * geo.dpr - geo.ox) / geo.size);
  const y = Math.floor(((e.clientY - rect.top) * geo.dpr - geo.oy) / geo.size);
  return x >= 0 && x < W && y >= 0 && y < H ? y * W + x : -1;
}

// Saved boards are checked against the sizes, rules and the hex length they must have.
function validSaved(s) {
  if (typeof s !== 'object' || s === null) return null;
  const b = /** @type {any} */ (s);
  if (!SIZES.includes(b.size) || !RULES.includes(b.rule) || typeof b.cells !== 'string')
    return null;
  const [w, h] = b.size.split('×').map(Number);
  if (b.cells.length !== (w * h) / 4 || !/^[0-9a-f]+$/.test(b.cells)) return null;
  return b;
}

function encode() {
  let s = '';
  for (let i = 0; i < N; i += 4)
    s += ((cells[i] << 3) | (cells[i + 1] << 2) | (cells[i + 2] << 1) | cells[i + 3]).toString(16);
  return s;
}

function restore(b) {
  setRunning(false);
  $('size').value = b.size;
  $('rule').value = b.rule;
  $('wrap').checked = b.wrap === true;
  wrap = b.wrap === true;
  parseRule(b.rule);
  resize(b.size);
  cells = new Uint8Array(N);
  for (let i = 0; i < b.cells.length; i += 1) {
    const v = parseInt(b.cells[i], 16);
    for (let k = 0; k < 4; k += 1) cells[i * 4 + k] = (v >> (3 - k)) & 1;
  }
  resetCounters();
  gen = Number.isInteger(b.gen) && b.gen >= 0 ? b.gen : 0;
  draw();
}

function newBoard() {
  setRunning(false);
  cells = new Uint8Array(N);
  rotation = 0;
  stampAt((H >> 1) * W + (W >> 1));
  resetCounters();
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
options('size', SIZES);
options('rule', RULES);
options(
  'pattern',
  PATTERNS.map(([name]) => name),
);

canvas.addEventListener('pointerdown', (e) => {
  const i = cellAt(e);
  if (i < 0) return;
  cursor = i;
  if (tool === 'stamp') {
    stampAt(i);
    return;
  }
  painting = true;
  brush = tool === 'erase' ? 0 : cells[i] ? 0 : 1;
  cells[i] = brush;
  edited();
});
canvas.addEventListener('pointermove', (e) => {
  const i = cellAt(e);
  if (painting && i >= 0 && cells[i] !== brush) {
    cells[i] = brush;
    edited();
  } else if (tool === 'stamp' && i !== hover) {
    hover = i;
    draw();
  }
});
for (const end of ['pointerup', 'pointercancel'])
  canvas.addEventListener(end, () => (painting = false));
canvas.addEventListener('pointerleave', () => {
  painting = false;
  hover = -1;
  draw();
});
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
    ArrowLeft: y * W + Math.max(0, x - 1),
    ArrowRight: y * W + Math.min(W - 1, x + 1),
    ArrowUp: Math.max(0, y - 1) * W + x,
    ArrowDown: Math.min(H - 1, y + 1) * W + x,
  };
  if (e.key in moves) {
    e.preventDefault();
    cursor = moves[e.key];
    hover = -1;
    draw();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    useTool(cursor);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const target = /** @type {Element} */ (e.target);
  if (target.closest?.('select, input')) return;
  if (e.key === ' ' && !target.closest?.('button')) {
    e.preventDefault();
    setRunning(!running);
  } else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') stepOnce();
  else if (e.key === 'r' || e.key === 'R') {
    rotation = (rotation + 1) % 4;
    draw();
  }
});

$('play').addEventListener('click', () => setRunning(!running));
$('step').addEventListener('click', stepOnce);
$('random').addEventListener('click', () => {
  setRunning(false);
  cells = Uint8Array.from({ length: N }, () => (Math.random() < 0.25 ? 1 : 0));
  resetCounters();
  draw();
});
$('clear').addEventListener('click', () => {
  setRunning(false);
  cells = new Uint8Array(N);
  resetCounters();
  draw();
});
for (const b of document.querySelectorAll('[data-tool]'))
  b.addEventListener('click', () => setTool(b.getAttribute('data-tool')));
$('tools').addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
  const order = ['draw', 'erase', 'stamp'];
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  const next = order[(order.indexOf(tool) + step + 3) % 3];
  setTool(next);
  /** @type {HTMLElement} */ (document.querySelector(`[data-tool="${next}"]`)).focus();
});
$('pattern').addEventListener('change', () => {
  rotation = 0;
  setTool('stamp');
});
$('rotate').addEventListener('click', () => {
  rotation = (rotation + 1) % 4;
  draw();
});
$('centre').addEventListener('click', () => stampAt((H >> 1) * W + (W >> 1)));
$('size').addEventListener('change', () => resize($('size').value));
$('rule').addEventListener('change', () => {
  parseRule($('rule').value);
  before = null;
});
$('wrap').addEventListener('change', () => {
  wrap = $('wrap').checked;
  before = null;
});
$('speed').addEventListener('input', () => {
  speed = Number($('speed').value) || 12;
  $('speed-out').textContent = `${speed}/s`;
});
$('save').addEventListener('click', () => {
  const board = { size: `${W}×${H}`, rule: $('rule').value, wrap, gen, cells: encode() };
  dash.storage.set('saved', board).then(
    () => note('Saved. The pane opens with this board.'),
    (err) => note(`Not saved: ${err.code ?? 'storage failed'}`),
  );
});
$('load').addEventListener('click', async () => {
  const b = validSaved(await dash.storage.get('saved').catch(() => undefined));
  if (b) {
    restore(b);
    note('Loaded the saved board.');
  } else note('Nothing saved yet.');
});

function applyProps(props) {
  const s = Math.round(Number(props.speed));
  speed = Number.isFinite(s) ? Math.min(Math.max(s, 1), 60) : 12;
  $('speed').value = String(speed);
  $('speed-out').textContent = `${speed}/s`;
  const rule = RULES.includes(String(props.rule)) ? String(props.rule) : RULES[0];
  $('rule').value = rule;
  parseRule(rule);
  wrap = props.wrap === true;
  $('wrap').checked = wrap;
  const names = PATTERNS.map(([name]) => name);
  $('pattern').value = names.includes(String(props.pattern)) ? props.pattern : names[0];
  const size = SIZES.includes(String(props.board)) ? String(props.board) : '72×48';
  $('size').value = size;
  resize(size);
  if (running) setRunning(true);
}

applyProps(dash.props);
dash.onProps(applyProps);
const saved = validSaved(await dash.storage.get('saved').catch(() => undefined));
if (saved) restore(saved);
else newBoard();
note(saved ? 'Opened your saved board. Press Play or Space.' : 'Press Play or Space to run.');
dash.onResize(fit);
window.addEventListener('resize', fit);
fit();
