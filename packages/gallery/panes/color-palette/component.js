// Makes five-colour palettes from a random hue: neighbouring hues at spread-out lightness.
// Locked colours stay when you generate again. The palette is kept in dash.storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const HEX = /^#[0-9a-f]{6}$/;
const stored = /** @type {any} */ (await dash.storage.get('palette').catch(() => undefined));
let colors = [];
let locked = [false, false, false, false, false];
if (
  Array.isArray(stored?.colors) &&
  stored.colors.length === 5 &&
  stored.colors.every((c) => HEX.test(c))
) {
  colors = stored.colors;
  if (Array.isArray(stored.locked)) locked = colors.map((_, i) => stored.locked[i] === true);
}

function hslToHex(h, s, l) {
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

// Relative luminance (WCAG 2), to choose dark or light text on each swatch.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const rand = (a, b) => a + Math.random() * (b - a);

function generate() {
  const base = rand(0, 360);
  const step = rand(18, 40) * (Math.random() < 0.5 ? -1 : 1);
  const light = [20, 38, 55, 72, 88].map((l) => l + rand(-5, 5));
  colors = light.map((l, i) =>
    locked[i] && colors[i] ? colors[i] : hslToHex((base + i * step + 360) % 360, rand(40, 80), l),
  );
  save();
  draw();
}

let timer;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('palette', { colors, locked })
      .catch((err) => dash.log('not saved:', err.code ?? err));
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

function draw() {
  $('swatches').replaceChildren(
    ...colors.map((hex, i) => {
      const li = document.createElement('li');
      li.style.background = hex;
      li.style.color = luminance(hex) > 0.18 ? '#1a1c1f' : '#ffffff';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'hex';
      copy.textContent = hex.toUpperCase();
      copy.setAttribute('aria-label', `Copy ${hex}`);
      copy.addEventListener('click', async () => {
        copy.textContent = (await copyText(hex)) ? 'Copied' : 'Blocked';
        setTimeout(() => (copy.textContent = hex.toUpperCase()), 1200);
      });
      const lock = document.createElement('button');
      lock.type = 'button';
      lock.className = 'lock';
      lock.textContent = locked[i] ? 'Locked' : 'Lock';
      lock.setAttribute('aria-pressed', String(locked[i]));
      lock.addEventListener('click', () => {
        locked[i] = !locked[i];
        save();
        draw();
      });
      li.append(copy, lock);
      return li;
    }),
  );
}

$('generate').addEventListener('click', generate);
$('copy-all').addEventListener('click', async () => {
  $('copy-all').textContent = (await copyText(colors.join(', '))) ? 'Copied' : 'Blocked';
  setTimeout(() => ($('copy-all').textContent = 'Copy all'), 1200);
});
document.addEventListener('keydown', (e) => {
  if (e.key === ' ' && !(/** @type {Element} */ (e.target).closest?.('button, input'))) {
    e.preventDefault();
    generate();
  }
});
if (colors.length === 5) draw();
else generate();
