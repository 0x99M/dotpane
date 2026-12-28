// Contrast lab: a WCAG contrast matrix of a palette, the nearest lighter or darker colour that
// makes a pair pass AA or AAA, and colour-blindness views of the pair and the palette.
// Runs in the browser only; the palette, the pair and the tab are kept in dash.storage.
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const fg = field('fg');
const bg = field('bg');
const fgPick = field('fg-pick');
const bgPick = field('bg-pick');

const MAX_COLOURS = 8;
const CHECKS = [
  ['AA text', 4.5],
  ['AA large', 3],
  ['AAA text', 7],
  ['AAA large', 4.5],
  ['UI parts', 3],
];
// Machado, Oliveira and Fernandes (2009), full severity, applied to linear RGB.
const VISION = [
  ['Normal vision', null],
  [
    'Protanopia',
    [
      [0.152286, 1.052583, -0.204868],
      [0.114503, 0.786281, 0.099216],
      [-0.003882, -0.048116, 1.051998],
    ],
  ],
  [
    'Deuteranopia',
    [
      [0.367322, 0.860646, -0.227968],
      [0.280085, 0.672501, 0.047413],
      [-0.01182, 0.04294, 0.968881],
    ],
  ],
  [
    'Tritanopia',
    [
      [1.255528, -0.076749, -0.178779],
      [-0.078411, 0.930809, 0.147602],
      [0.004733, 0.691367, 0.3039],
    ],
  ],
  ['Achromatopsia', 'grey'],
];

let tab = 'matrix';
/** @type {string[]} */
let palette = [];
let timer;

function hex(value) {
  const s = String(value ?? '')
    .trim()
    .replace(/^#/u, '')
    .toLowerCase();
  if (/^[0-9a-f]{3}$/u.test(s)) return `#${[...s].map((c) => c + c).join('')}`;
  if (/^[0-9a-f]{6}$/u.test(s)) return `#${s}`;
  return null;
}

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const toHex = (c) =>
  `#${c
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function luminance(h) {
  const [r, g, b] = rgb(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const show = (r) => `${(Math.floor(r * 100) / 100).toFixed(2)}:1`;
const grade = (r) => (r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? 'AA large' : 'Fail');

function toHsl(h) {
  const [r, g, b] = rgb(h);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l * 100];
  const s = d / (1 - Math.abs(2 * l - 1));
  let hue;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, s * 100, l * 100];
}

function fromHsl(hue, sat, light) {
  const s = sat / 100;
  const l = light / 100;
  const k = (n) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0), f(8), f(4)]);
}

// Step the lightness of the colour and keep the first that passes. A background only moves away
// from the text (a white page should not turn dark); text may also cross to the other side.
function nearest(colour, against, need, anyWay) {
  const [h, s, l] = toHsl(colour);
  const away = luminance(colour) >= luminance(against) ? 1 : -1;
  for (let step = 0.5; step <= 100; step += 0.5)
    for (const dir of anyWay ? [away, -away] : [away]) {
      const light = l + dir * step;
      if (light < 0 || light > 100) continue;
      const candidate = fromHsl(h, s, light);
      if (ratio(candidate, against) >= need) return { hex: candidate, from: l, to: light };
    }
  return null;
}

function simulate(h, m) {
  if (m === null) return h;
  const [r, g, b] = rgb(h).map(lin);
  if (m === 'grey') {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return toHex([y, y, y].map(gamma));
  }
  return toHex(m.map(([x, y, z]) => gamma(Math.min(1, Math.max(0, x * r + y * g + z * b)))));
}

function el(tag, cls = '', text = '') {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function paletteFrom(list) {
  const out = (Array.isArray(list) ? list : []).map(hex).filter((h) => h !== null);
  return [...new Set(out)].slice(0, MAX_COLOURS);
}

// ---- Matrix ----
function renderChips() {
  $('chips').replaceChildren(
    ...palette.map((colour, i) => {
      const chip = el('span', 'chip');
      const pick = document.createElement('input');
      pick.type = 'color';
      pick.value = colour;
      pick.setAttribute('aria-label', `Colour ${i + 1}, ${colour}`);
      pick.title = colour;
      pick.addEventListener('input', () => {
        palette[i] = pick.value;
        pick.title = pick.value;
        renderMatrix();
        save();
      });
      const remove = el('button', '', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${colour}`);
      remove.addEventListener('click', () => {
        palette.splice(i, 1);
        renderChips();
        renderMatrix();
        save();
      });
      chip.append(pick, remove);
      return chip;
    }),
  );
  /** @type {HTMLButtonElement} */ ($('add')).disabled = palette.length >= MAX_COLOURS;
}

function renderMatrix() {
  const table = $('matrix');
  if (palette.length < 2) {
    table.replaceChildren();
    $('summary').textContent = 'Add at least two colours.';
    return;
  }
  const head = el('tr');
  head.append(el('th', '', 'Text ↓ on →'));
  for (const b of palette) {
    const th = el('th');
    const dot = el('i');
    dot.style.background = b;
    th.append(dot, b);
    head.append(th);
  }
  let aa = 0;
  let pairs = 0;
  const rows = palette.map((a) => {
    const tr = el('tr');
    const th = el('th');
    const dot = el('i');
    dot.style.background = a;
    th.append(dot, a);
    tr.append(th);
    for (const b of palette) {
      const td = el('td');
      const cell = el('button', a === b ? 'cell same' : 'cell');
      cell.setAttribute('type', 'button');
      cell.style.background = b;
      cell.style.color = a;
      if (a === b) {
        cell.textContent = '-';
        /** @type {HTMLButtonElement} */ (cell).disabled = true;
      } else {
        const r = ratio(a, b);
        pairs += 1;
        if (r >= 4.5) aa += 1;
        cell.append(show(r), el('small', '', grade(r)));
        cell.title = `${a} on ${b}: ${show(r)}, ${grade(r)}. Open this pair`;
        cell.addEventListener('click', () => {
          fg.value = a;
          bg.value = b;
          tab = 'pair';
          render();
          save();
        });
      }
      td.append(cell);
      tr.append(td);
    }
    return tr;
  });
  table.replaceChildren(head, ...rows);
  $('summary').textContent = `${aa} of ${pairs} pairs pass AA for normal text.`;
}

// ---- Pair and fixes ----
function pair() {
  return [hex(fg.value), hex(bg.value)];
}

function renderPair() {
  const [a, b] = pair();
  fg.setAttribute('aria-invalid', String(a === null));
  bg.setAttribute('aria-invalid', String(b === null));
  const fixes = $('fixes');
  if (a === null || b === null) {
    $('ratio').textContent = '-';
    $('verdict').textContent = 'Type hex colours such as #1a1c1f';
    $('checks').replaceChildren();
    fixes.replaceChildren(el('li', 'none', 'Waiting for two valid colours.'));
    return;
  }
  fgPick.value = a;
  bgPick.value = b;
  const sample = $('sample');
  sample.style.color = a;
  sample.style.background = b;
  const r = ratio(a, b);
  $('ratio').textContent = show(r);
  $('verdict').textContent = grade(r) === 'Fail' ? 'Too low' : `Passes ${grade(r)}`;
  $('checks').replaceChildren(
    ...CHECKS.map(([label, need]) => {
      const pass = r >= Number(need);
      return el('li', pass ? 'pass' : 'fail', `${pass ? '✓' : '✗'} ${label}`);
    }),
  );

  const items = [];
  for (const [level, need] of /** @type {const} */ ([
    ['AA', 4.5],
    ['AAA', 7],
  ])) {
    if (r >= need) {
      items.push(el('li', 'none', `Already passes ${level} (${need}:1).`));
      continue;
    }
    for (const which of ['text', 'background']) {
      const isText = which === 'text';
      const found = nearest(isText ? a : b, isText ? b : a, need, isText);
      if (!found) {
        const how = isText ? 'No lightness of this text hue' : 'Changing the background alone';
        items.push(el('li', 'none', `${how} can't reach ${level}.`));
        continue;
      }
      const [ta, tb] = isText ? [found.hex, b] : [a, found.hex];
      const li = el('li');
      const swatch = el('span', 'swatch', 'Aa');
      swatch.style.color = ta;
      swatch.style.background = tb;
      const info = el('p');
      const code = el('code', '', found.hex);
      const word = found.to < found.from ? 'darker' : 'lighter';
      info.append(
        `${level} · ${which} `,
        code,
        el(
          'small',
          '',
          `${show(ratio(ta, tb))}, ${word}: lightness ${Math.round(found.from)}% → ${Math.round(found.to)}%`,
        ),
      );
      const use = el('button', 'use', 'Use');
      use.setAttribute('type', 'button');
      use.setAttribute('aria-label', `Use ${found.hex} as the ${which} colour`);
      use.addEventListener('click', () => {
        (isText ? fg : bg).value = found.hex;
        renderPair();
        save();
      });
      li.append(swatch, info, use);
      items.push(li);
    }
  }
  fixes.replaceChildren(...items);
}

// ---- Vision ----
function renderVision() {
  const [a, b] = pair();
  $('vision').replaceChildren(
    ...VISION.map(([name, m]) => {
      const li = el('li');
      if (a && b) {
        const sa = simulate(a, m);
        const sb = simulate(b, m);
        const swatch = el('span', 'swatch', 'Aa sample');
        swatch.style.color = sa;
        swatch.style.background = sb;
        const r = ratio(sa, sb);
        const line = el('p');
        line.append(el('b', '', String(name)), el('span', r >= 4.5 ? 'ok' : 'bad', show(r)));
        li.append(swatch, line);
      } else li.append(el('p', '', String(name)));
      const strip = el('span', 'strip');
      strip.setAttribute('aria-label', `The palette with ${String(name).toLowerCase()}`);
      for (const c of palette) {
        const i = el('i');
        i.style.background = simulate(c, m);
        strip.append(i);
      }
      li.append(strip);
      return li;
    }),
  );
}

// ---- Tabs, saving, wiring ----
function render() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== tab;
  if (tab === 'matrix') renderMatrix();
  if (tab === 'pair') renderPair();
  if (tab === 'vision') renderVision();
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const [a, b] = pair();
    dash.storage
      .set('lab', { tab, palette, text: a ?? '', background: b ?? '' })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'matrix';
    render();
    save();
  });
for (const [text, pick] of [
  [fg, fgPick],
  [bg, bgPick],
]) {
  text.addEventListener('input', () => {
    renderPair();
    save();
  });
  pick.addEventListener('input', () => {
    text.value = pick.value;
    renderPair();
    save();
  });
}
$('swap').addEventListener('click', () => {
  [fg.value, bg.value] = [bg.value, fg.value];
  renderPair();
  save();
});
$('add').addEventListener('click', () => {
  if (palette.length >= MAX_COLOURS) return;
  palette.push(fromHsl((palette.length * 47) % 360, 60, 50));
  renderChips();
  renderMatrix();
  save();
});
$('reset').addEventListener('click', () => {
  palette = paletteFrom(dash.props.palette);
  renderChips();
  renderMatrix();
  save();
});
dash.onProps((props) => {
  palette = paletteFrom(props.palette);
  renderChips();
  render();
});

/** @type {any} */
let saved = {};
try {
  saved = (await dash.storage.get('lab')) ?? {};
} catch (err) {
  dash.log('could not read the lab:', err.code ?? err);
}
palette = Array.isArray(saved.palette)
  ? paletteFrom(saved.palette)
  : paletteFrom(dash.props.palette);
tab = ['matrix', 'pair', 'vision'].includes(saved.tab) ? saved.tab : 'matrix';
fg.value = hex(saved.text) ?? palette[3] ?? '#3f5800';
bg.value = hex(saved.background) ?? palette[2] ?? '#c9f24d';
renderChips();
render();
