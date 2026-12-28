// A CSS gradient studio: linear, radial or conic, repeating or not, with draggable colour stops,
// opacity, presets and saved gradients. Colours are checked before they reach a style; the
// gradient being edited and the saved ones are kept in dash.storage.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const TYPES = ['linear', 'radial', 'conic'];
const SHAPES = ['ellipse', 'circle'];
const SIZES = ['farthest-corner', 'farthest-side', 'closest-corner', 'closest-side'];
const MAX_STOPS = 12;
const MAX_SAVED = 30;

const base = { repeating: false, angle: 90, shape: 'ellipse', size: 'farthest-corner' };
// A preset: its name, what differs from the base, and its stops as 'colour position [opacity]'.
const preset = (name, extra, list) => ({
  name,
  g: {
    ...base,
    x: 50,
    y: 50,
    ...extra,
    stops: list.split(',').map((s) => {
      const [c, p, a = '100'] = s.trim().split(' ');
      return { c, p: Number(p), a: Number(a) };
    }),
  },
});
const PRESETS = [
  preset('Lime dusk', { type: 'linear', angle: 135 }, '#c9f24d 0, #1a6b5c 100'),
  preset('Sunrise', { type: 'linear', angle: 180 }, '#ffd166 0, #f4845f 55, #7a3b69 100'),
  preset('Sea glass', { type: 'linear', angle: 45 }, '#d8f3dc 0, #74c69d 50, #1b4332 100'),
  preset('Ink', { type: 'linear', angle: 160 }, '#3a3f47 0, #1a1c1f 100'),
  preset(
    'Spotlight',
    { type: 'radial', shape: 'circle', y: 30 },
    '#fff7d6 0, #f2c14e 35, #2b2d42 100',
  ),
  preset('Halo', { type: 'radial' }, '#c9f24d 0 90, #c9f24d 40 0'),
  preset(
    'Colour wheel',
    { type: 'conic', angle: 0 },
    '#ff4d4d 0, #ffd84d 17, #6af24d 33, #4df2e5 50, #4d6af2 67, #d84df2 83, #ff4d4d 100',
  ),
  preset(
    'Stripes',
    { type: 'linear', repeating: true, angle: 45 },
    '#1a1c1f 0, #1a1c1f 5, #c9f24d 5, #c9f24d 10',
  ),
];

/** @type {any} */
let g = JSON.parse(JSON.stringify(PRESETS[0].g));
let sel = 0;
/** @type {{ name: string, g: any }[]} */
let saved = [];
let saveTimer;
let pendingDelete = -1;

// Colours

function normHex(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(String(value).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

// Hex, or any CSS colour the browser knows (a name, rgb(), hsl()), as '#rrggbb'.
function toHex(value) {
  const hex = normHex(value);
  if (hex) return hex;
  const probe = document.createElement('span');
  probe.style.color = String(value).trim();
  if (probe.style.color === '') return null;
  document.body.append(probe);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/u.exec(getComputedStyle(probe).color);
  probe.remove();
  return m
    ? `#${m
        .slice(1, 4)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')}`
    : null;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (parts) =>
  `#${parts
    .map((n) =>
      Math.round(Math.min(255, Math.max(0, n)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return hexOf([0, 8, 4].map((n) => f(n) * 255));
}

function stopColour(s) {
  if (s.a >= 100) return s.c;
  const [r, gr, b] = rgb(s.c);
  return `rgba(${r}, ${gr}, ${b}, ${Math.round(s.a) / 100})`;
}

const sortedStops = (x = g) => [...x.stops].sort((a, b) => a.p - b.p);

// The colour and opacity a gradient has at p% along the bar, for a new stop.
function colourAt(p) {
  const list = sortedStops();
  const next = list.findIndex((s) => s.p >= p);
  if (next <= 0) return next === 0 ? list[0] : list[list.length - 1];
  const a = list[next - 1];
  const b = list[next];
  const t = b.p === a.p ? 0 : (p - a.p) / (b.p - a.p);
  const ca = rgb(a.c);
  const cb = rgb(b.c);
  return { c: hexOf(ca.map((v, i) => v + (cb[i] - v) * t)), a: Math.round(a.a + (b.a - a.a) * t) };
}

// ---- CSS ------------------------------------------------------------------------------------

function cssImage(x = g) {
  const list = sortedStops(x)
    .map((s) => `${stopColour(s)} ${s.p}%`)
    .join(', ');
  const at = `at ${x.x}% ${x.y}%`;
  const rep = x.repeating ? 'repeating-' : '';
  if (x.type === 'radial') return `${rep}radial-gradient(${x.shape} ${x.size} ${at}, ${list})`;
  if (x.type === 'conic') return `${rep}conic-gradient(from ${x.angle}deg ${at}, ${list})`;
  return `${rep}linear-gradient(${x.angle}deg, ${list})`;
}

function fallback(x = g) {
  const sum = [0, 0, 0];
  for (const s of x.stops) rgb(s.c).forEach((v, i) => (sum[i] += v));
  return hexOf(sum.map((v) => v / x.stops.length));
}

// Drawing

function drawOutput() {
  $('fill').style.backgroundImage = cssImage();
  const bar = sortedStops()
    .map((s) => `${stopColour(s)} ${s.p}%`)
    .join(', ');
  $('track-fill').style.backgroundImage = `linear-gradient(90deg, ${bar})`;
  $('css').textContent = `background-color: ${fallback()};\nbackground-image: ${cssImage()};`;
  $('copy').textContent = 'Copy';
  for (const [i, h] of [...$('handles').children].entries()) {
    const s = g.stops[i];
    h.style.left = `${s.p}%`;
    h.style.backgroundColor = s.c;
    h.setAttribute('aria-label', `Stop ${i + 1}: ${s.c} at ${s.p}%`);
    h.classList.toggle('on', i === sel);
  }
}

function drawStop() {
  const s = g.stops[sel];
  $('stop-title').textContent = `Stop ${sel + 1} of ${g.stops.length}`;
  $('stop-color').value = s.c;
  if (document.activeElement !== $('stop-hex')) $('stop-hex').value = s.c;
  $('stop-hex').classList.remove('bad');
  if (document.activeElement !== $('stop-pos')) $('stop-pos').value = String(s.p);
  if (document.activeElement !== $('stop-alpha')) $('stop-alpha').value = String(s.a);
  $('del-stop').disabled = g.stops.length <= 2;
}

function drawHandles() {
  const handles = g.stops.map((_, i) => {
    const h = document.createElement('button');
    h.type = 'button';
    h.className = 'handle';
    h.dataset.i = String(i);
    return h;
  });
  $('handles').replaceChildren(...handles);
}

function drawControls() {
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-type]')))
    b.setAttribute('aria-pressed', String(b.dataset.type === g.type));
  for (const f of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-for]')))
    f.hidden = !f.dataset.for.split(' ').includes(g.type);
  $('repeating').checked = g.repeating;
  $('angle').value = String(g.angle);
  $('angle-value').textContent = `${g.angle}°`;
  $('shape').value = g.shape;
  $('size').value = g.size;
  for (const k of ['x', 'y']) {
    $(k).value = String(g[k]);
    $(`${k}-value`).textContent = `${g[k]}%`;
  }
}

function drawAll() {
  sel = Math.min(sel, g.stops.length - 1);
  drawHandles();
  drawControls();
  drawStop();
  drawOutput();
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('current', g).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function edit(fn, all = false) {
  fn();
  if (all) drawAll();
  else {
    drawControls();
    drawStop();
    drawOutput();
  }
  save();
}

// Stop bar

const clampPct = (n) => Math.min(100, Math.max(0, Math.round(n)));
let dragging = false;

function pctAt(clientX) {
  const r = $('track').getBoundingClientRect();
  return r.width > 0 ? clampPct(((clientX - r.left) / r.width) * 100) : 0;
}

$('track').addEventListener('pointerdown', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.classList.contains('handle')) {
    sel = Number(t.dataset.i);
    dragging = true;
    t.setPointerCapture(e.pointerId);
    t.focus();
    drawStop();
    drawOutput();
    return;
  }
  if (g.stops.length >= MAX_STOPS) return;
  const p = pctAt(e.clientX);
  edit(() => {
    g.stops.push({ ...colourAt(p), p });
    sel = g.stops.length - 1;
  }, true);
});
$('track').addEventListener('pointermove', (e) => {
  if (!dragging) return;
  g.stops[sel].p = pctAt(e.clientX);
  drawStop();
  drawOutput();
});
for (const ev of ['pointerup', 'pointercancel'])
  $('track').addEventListener(ev, () => {
    if (dragging) save();
    dragging = false;
  });
$('handles').addEventListener('keydown', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (!t.classList.contains('handle')) return;
  sel = Number(t.dataset.i);
  const step = e.shiftKey ? 10 : 1;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    edit(
      () => (g.stops[sel].p = clampPct(g.stops[sel].p + (e.key === 'ArrowLeft' ? -step : step))),
    );
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && g.stops.length > 2) {
    e.preventDefault();
    edit(() => g.stops.splice(sel, 1), true);
  }
});
$('handles').addEventListener('focusin', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (!t.classList.contains('handle')) return;
  sel = Number(t.dataset.i);
  drawStop();
  drawOutput();
});

// Controls

for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-type]')))
  b.addEventListener('click', () => edit(() => (g.type = b.dataset.type)));
$('repeating').addEventListener('change', () => edit(() => (g.repeating = $('repeating').checked)));
$('angle').addEventListener('input', () => edit(() => (g.angle = Number($('angle').value))));
$('shape').addEventListener('change', () => edit(() => (g.shape = $('shape').value)));
$('size').addEventListener('change', () => edit(() => (g.size = $('size').value)));
for (const k of ['x', 'y'])
  $(k).addEventListener('input', () => edit(() => (g[k] = Number($(k).value))));

$('stop-color').addEventListener('input', () => {
  const hex = normHex($('stop-color').value);
  if (hex) edit(() => (g.stops[sel].c = hex));
});
$('stop-hex').addEventListener('change', () => {
  const hex = toHex($('stop-hex').value);
  if (hex) edit(() => (g.stops[sel].c = hex));
  else $('stop-hex').classList.add('bad');
});
$('stop-hex').addEventListener('input', () => {
  const hex = normHex($('stop-hex').value);
  if (hex) edit(() => (g.stops[sel].c = hex));
});
for (const [id, key] of [
  ['stop-pos', 'p'],
  ['stop-alpha', 'a'],
])
  $(id).addEventListener('input', () => {
    const n = Number($(id).value);
    if ($(id).value !== '' && Number.isFinite(n)) edit(() => (g.stops[sel][key] = clampPct(n)));
  });
for (const id of ['stop-pos', 'stop-alpha', 'stop-hex']) $(id).addEventListener('blur', drawStop);

$('del-stop').addEventListener('click', () => {
  if (g.stops.length > 2) edit(() => g.stops.splice(sel, 1), true);
});
$('reverse').addEventListener('click', () =>
  edit(() => {
    for (const s of g.stops) s.p = 100 - s.p;
  }),
);
$('random').addEventListener('click', () =>
  edit(() => {
    const h = Math.floor(Math.random() * 360);
    const n = 2 + Math.floor(Math.random() * 2);
    const turn = 25 + Math.floor(Math.random() * 60);
    g.stops = Array.from({ length: n }, (_, i) => ({
      c: hslHex((h + i * turn) % 360, 0.55 + Math.random() * 0.4, 0.35 + Math.random() * 0.35),
      p: Math.round((i / (n - 1)) * 100),
      a: 100,
    }));
    g.angle = Math.floor(Math.random() * 8) * 45;
    sel = 0;
  }, true),
);

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

$('copy').addEventListener('click', async () => {
  const ok = await copyText($('css').textContent);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren($('css'));
});

// Library

function swatch(name, x, onPick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.title = `Use ${name}`;
  const chip = document.createElement('span');
  chip.className = 'chip';
  chip.style.backgroundImage = cssImage(x);
  const label = document.createElement('span');
  label.className = 'swatch-name';
  label.textContent = name;
  b.append(chip, label);
  b.addEventListener('click', onPick);
  return b;
}

function load(x) {
  g = JSON.parse(JSON.stringify(x));
  sel = 0;
  drawAll();
  save();
}

function drawLibrary() {
  $('presets').replaceChildren(...PRESETS.map((p) => swatch(p.name, p.g, () => load(p.g))));
  if (saved.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Nothing saved yet. Name the gradient you are editing and press Save.';
    $('saved').replaceChildren(p);
    return;
  }
  $('saved').replaceChildren(
    ...saved.map((s, i) => {
      const wrap = document.createElement('div');
      wrap.className = 'saved-item';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = pendingDelete === i ? 'del sure' : 'del';
      del.textContent = pendingDelete === i ? 'Delete?' : '×';
      del.setAttribute(
        'aria-label',
        pendingDelete === i ? `Confirm deleting ${s.name}` : `Delete ${s.name}`,
      );
      del.addEventListener('click', () => {
        if (pendingDelete !== i) pendingDelete = i;
        else {
          saved.splice(i, 1);
          pendingDelete = -1;
          storeSaved();
        }
        drawLibrary();
      });
      wrap.append(
        swatch(s.name, s.g, () => load(s.g)),
        del,
      );
      return wrap;
    }),
  );
}

function storeSaved() {
  dash.storage.set('saved', saved).catch((err) => dash.log('not saved:', err.code ?? err));
}

$('save').addEventListener('click', () => {
  const name = $('name').value.trim() || `Gradient ${saved.length + 1}`;
  const at = saved.findIndex((s) => s.name === name);
  if (at >= 0) saved[at].g = JSON.parse(JSON.stringify(g));
  else if (saved.length >= MAX_SAVED) {
    $('name').value = '';
    $('name').placeholder = `Up to ${MAX_SAVED}: delete one first`;
    return;
  } else saved.push({ name, g: JSON.parse(JSON.stringify(g)) });
  $('name').value = '';
  pendingDelete = -1;
  storeSaved();
  drawLibrary();
});

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));

// Start

// A stored gradient is used only with known values and checked colours.
function clean(x) {
  if (!x || typeof x !== 'object' || !Array.isArray(x.stops)) return null;
  const pct = (n) => Number.isFinite(n) && n >= 0 && n <= 100;
  const list = x.stops
    .slice(0, MAX_STOPS)
    .map((s) => ({ c: normHex(s?.c), p: Number(s?.p), a: Number(s?.a) }))
    .filter((s) => s.c !== null && pct(s.p) && pct(s.a));
  const angle = Number(x.angle);
  if (
    list.length < 2 ||
    !TYPES.includes(x.type) ||
    !SHAPES.includes(x.shape) ||
    !SIZES.includes(x.size) ||
    !(Number.isInteger(angle) && angle >= 0 && angle < 360) ||
    !pct(Number(x.x)) ||
    !pct(Number(x.y))
  )
    return null;
  return {
    type: x.type,
    repeating: x.repeating === true,
    angle,
    shape: x.shape,
    size: x.size,
    x: Number(x.x),
    y: Number(x.y),
    stops: list,
  };
}

function applyProps(props) {
  for (const id of ['preview', 'track']) $(id).classList.toggle('checker', props.checker !== false);
}

try {
  const [current, list] = await Promise.all([
    dash.storage.get('current'),
    dash.storage.get('saved'),
  ]);
  const c = clean(current);
  if (c) g = c;
  if (Array.isArray(list))
    saved = list
      .slice(0, MAX_SAVED)
      .map((s) => ({
        name: typeof s?.name === 'string' ? s.name.slice(0, 40) : '',
        g: clean(s?.g),
      }))
      .filter((s) => s.name !== '' && s.g !== null);
} catch (err) {
  dash.log('could not read saved gradients:', err.code ?? err);
}
drawAll();
drawLibrary();
applyProps(dash.props);
dash.onProps(applyProps);
setTab(dash.props.tab === 'Library' ? 'library' : 'edit');
