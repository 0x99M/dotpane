// Builds five-colour palettes from a base colour and a harmony rule, checks the WCAG contrast of
// every pair, and keeps the current palette and saved ones in dash.storage. Locks keep a colour.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const HEX = /^#[0-9a-f]{6}$/;
const HARMONIES = {
  // Hue offsets from the base for the five slots.
  Analogous: [-40, -20, 0, 20, 40],
  Complementary: [180, 0, 0, 180, 0],
  'Split complementary': [150, 210, 0, 150, 210],
  Triad: [120, 240, 0, 120, 240],
  Tetrad: [90, 180, 0, 270, 180],
  Monochrome: [0, 0, 0, 0, 0],
  Random: null,
};
const validPalette = (p) => Array.isArray(p) && p.length === 5 && p.every((c) => HEX.test(c));
const [current, storedSaved] = /** @type {any[]} */ (
  await Promise.all([
    dash.storage.get('current').catch(() => undefined),
    dash.storage.get('saved').catch(() => undefined),
  ])
);
let colors = validPalette(current?.colors) ? current.colors : [];
let locked = colors.map((_, i) => current?.locked?.[i] === true);
let saved = Array.isArray(storedSaved) ? storedSaved.filter(validPalette).slice(0, 30) : [];
let harmony = 'Analogous';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s /= 100;
  l /= 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function hexToHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// WCAG 2 contrast ratio, from 1 (none) to 21 (black on white).
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function generate(randomBase) {
  if (randomBase) $('base').value = hslToHex(rand(0, 360), rand(45, 80), rand(40, 60));
  const [h, s, l] = hexToHsl($('base').value);
  const offsets = HARMONIES[harmony];
  // Lightness spreads out around the base so the palette has darks and lights to pair.
  const lights = harmony === 'Monochrome' ? [18, 34, 50, 68, 86] : [24, 40, l, 70, 88];
  colors = lights.map((li, i) => {
    if (locked[i] && colors[i]) return colors[i];
    if (offsets === null) return hslToHex(rand(0, 360), rand(35, 85), rand(20, 88));
    if (i === 2) return $('base').value;
    const sat = harmony === 'Monochrome' ? s : clamp(s + rand(-15, 10), 20, 95);
    return hslToHex(h + offsets[i], sat, clamp(li + rand(-4, 4), 8, 94));
  });
  if (!locked.length) locked = [false, false, false, false, false];
  save();
  draw();
}

let timer;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    Promise.all([
      dash.storage.set('current', { colors, locked }),
      dash.storage.set('saved', saved),
    ]).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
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

function flash(button, text) {
  const before = button.textContent;
  button.textContent = text;
  setTimeout(() => (button.textContent = before), 1200);
}

const ink = (hex) => (contrast(hex, '#1a1c1f') >= contrast(hex, '#ffffff') ? '#1a1c1f' : '#ffffff');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawSwatches() {
  $('swatches').replaceChildren(
    ...colors.map((hex, i) => {
      const li = el('li');
      li.style.background = hex;
      li.style.color = ink(hex);
      const pick = el('input');
      pick.type = 'color';
      pick.value = hex;
      pick.setAttribute('aria-label', `Change colour ${i + 1}`);
      pick.addEventListener('change', () => {
        colors[i] = pick.value;
        locked[i] = true;
        save();
        draw();
      });
      const copy = el('button', 'hex', hex.toUpperCase());
      copy.type = 'button';
      copy.setAttribute('aria-label', `Copy ${hex}`);
      copy.addEventListener('click', async () =>
        flash(copy, (await copyText(hex)) ? 'Copied' : 'Blocked'),
      );
      const lock = el('button', 'lock', locked[i] ? 'Locked' : 'Lock');
      lock.type = 'button';
      lock.setAttribute('aria-pressed', String(locked[i]));
      lock.addEventListener('click', () => {
        locked[i] = !locked[i];
        save();
        draw();
      });
      li.append(pick, copy, lock);
      return li;
    }),
  );
}

function grade(ratio) {
  if (ratio >= 7) return ['AAA', 'aaa'];
  if (ratio >= 4.5) return ['AA', 'aa'];
  if (ratio >= 3) return ['AA large', 'large'];
  return ['Fail', 'fail'];
}

function drawMatrix() {
  const cells = [el('span', 'corner')];
  for (const bg of colors) {
    const head = el('span', 'chip');
    head.style.background = bg;
    head.setAttribute('role', 'columnheader');
    head.setAttribute('aria-label', `Background ${bg}`);
    cells.push(head);
  }
  colors.forEach((fg) => {
    const head = el('span', 'chip');
    head.style.background = fg;
    head.setAttribute('role', 'rowheader');
    head.setAttribute('aria-label', `Text ${fg}`);
    cells.push(head);
    for (const bg of colors) {
      if (fg === bg) {
        cells.push(el('span', 'cell same', '—'));
        continue;
      }
      const ratio = contrast(fg, bg);
      const [label, cls] = grade(ratio);
      const cell = el('span', `cell ${cls}`);
      cell.setAttribute('role', 'cell');
      cell.style.background = bg;
      cell.style.color = fg;
      cell.title = `${fg} on ${bg}: ${ratio.toFixed(2)}:1, ${label}`;
      cell.append(el('b', '', ratio.toFixed(1)), el('small', '', label));
      cells.push(cell);
    }
  });
  $('matrix').replaceChildren(...cells);
}

function drawSaved() {
  $('saved').replaceChildren(
    ...saved.map((palette, n) => {
      const li = el('li');
      const open = el('button', 'open');
      open.type = 'button';
      open.setAttribute('aria-label', `Open palette ${palette.join(', ')}`);
      for (const hex of palette) {
        const chip = el('span');
        chip.style.background = hex;
        open.append(chip);
      }
      open.addEventListener('click', () => {
        colors = [...palette];
        locked = [false, false, false, false, false];
        $('base').value = colors[2];
        save();
        draw();
      });
      const x = el('button', 'x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', `Delete saved palette ${n + 1}`);
      x.addEventListener('click', () => {
        saved = saved.filter((p) => p !== palette);
        save();
        drawSaved();
      });
      li.append(open, x);
      return li;
    }),
  );
  $('no-saved').hidden = saved.length > 0;
}

function draw() {
  drawSwatches();
  drawMatrix();
  drawSaved();
}

$('harmony').replaceChildren(
  ...Object.keys(HARMONIES).map((name) => {
    const option = el('option', '', name);
    option.value = name;
    return option;
  }),
);
$('harmony').addEventListener('change', (e) => {
  harmony = e.target.value;
  generate(false);
});
$('base').addEventListener('change', () => generate(false));
$('generate').addEventListener('click', () => generate(true));
$('save').addEventListener('click', () => {
  const key = colors.join();
  if (!saved.some((p) => p.join() === key)) saved = [[...colors], ...saved].slice(0, 30);
  save();
  drawSaved();
  flash($('save'), 'Saved');
});
$('css').addEventListener('click', async () => {
  const css = `:root {\n${colors.map((c, i) => `  --color-${i + 1}: ${c};`).join('\n')}\n}`;
  flash($('css'), (await copyText(css)) ? 'Copied' : 'Blocked');
});
document.addEventListener('keydown', (e) => {
  if (e.key === ' ' && !(/** @type {Element} */ (e.target).closest?.('button, input, select'))) {
    e.preventDefault();
    generate(true);
  }
});
function applyProps(props) {
  harmony = Object.hasOwn(HARMONIES, props.harmony) ? props.harmony : 'Analogous';
  $('harmony').value = harmony;
}
dash.onProps((props) => {
  applyProps(props);
  generate(false);
});
applyProps(dash.props);
if (colors.length === 5) {
  $('base').value = colors[2];
  draw();
} else generate(false);
