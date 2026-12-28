// QR codes for text, Wi-Fi networks and contact cards, encoded in the pane (byte mode, levels
// L to H, best of eight masks) with colours, margin and export size, and a saved list in storage.
const ECC = {
  L: '7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30',
  M: '10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28',
  Q: '13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30',
  H: '17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30',
};
const BLOCKS = {
  L: '1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25',
  M: '1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49',
  Q: '1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68',
  H: '1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81',
};
const table = (s) => s.split(',').map(Number);
const ECC_N = Object.fromEntries(Object.entries(ECC).map(([k, v]) => [k, table(v)]));
const BLOCK_N = Object.fromEntries(Object.entries(BLOCKS).map(([k, v]) => [k, table(v)]));
const FORMAT = { L: 1, M: 0, Q: 3, H: 2 };

function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
const dataCodewords = (v, ecl) =>
  Math.floor(rawModules(v) / 8) - ECC_N[ecl][v - 1] * BLOCK_N[ecl][v - 1];

// The most bytes that fit at this level in this version.
const capacity = (v, ecl) => Math.floor((dataCodewords(v, ecl) * 8 - 4 - (v < 10 ? 8 : 16)) / 8);

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  const r = new Array(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      r[j] = gfMul(r[j], root);
      if (j + 1 < degree) r[j] ^= r[j + 1];
    }
    root = gfMul(root, 2);
  }
  return r;
}

function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) {
    const f = b ^ /** @type {number} */ (r.shift());
    r.push(0);
    div.forEach((c, i) => (r[i] ^= gfMul(c, f)));
  }
  return r;
}

function alignment(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let p = v * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/**
 * Encode bytes as a QR code. Returns null when they do not fit in version 40.
 * @param {Uint8Array} bytes
 * @param {'L'|'M'|'Q'|'H'} ecl
 * @param {number} [forceMask]
 * @param {number} [forceVersion]
 */
function encodeQr(bytes, ecl, forceMask, forceVersion) {
  let v = forceVersion ?? 1;
  while (v <= 40 && bytes.length > capacity(v, ecl)) {
    if (forceVersion) return null;
    v++;
  }
  if (v > 40) return null;
  // Data bits: mode, count, bytes, terminator, padding.
  const bits = [];
  const put = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = dataCodewords(v, ecl) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));

  // Error correction blocks, then interleave.
  const nBlocks = BLOCK_N[ecl][v - 1];
  const eccLen = ECC_N[ecl][v - 1];
  const raw = Math.floor(rawModules(v) / 8);
  const nShort = nBlocks - (raw % nBlocks);
  const shortLen = Math.floor(raw / nBlocks);
  const div = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < nBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, div);
    if (i < nShort) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const words = [];
  for (let i = 0; i < blocks[0].length; i++)
    blocks.forEach((b, j) => {
      if (i !== shortLen - eccLen || j >= nShort) words.push(b[i]);
    });

  const size = v * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    grid[y][x] = dark;
    fixed[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
  const al = alignment(v);
  al.forEach((ay, i) =>
    al.forEach((ax, j) => {
      const corner =
        (i === 0 && j === 0) ||
        (i === 0 && j === al.length - 1) ||
        (i === al.length - 1 && j === 0);
      if (corner) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  const drawFormat = (mask) => {
    const d = (FORMAT[ecl] << 3) | mask;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const f = ((d << 10) | r) ^ 0x5412;
    const bit = (i) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const f = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const b = ((f >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const c = Math.floor(i / 3);
      set(a, c, b);
      set(c, a, b);
    }
  }
  // Codewords in the zigzag order.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && i < words.length * 8) {
          grid[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
  }
  const applyMask = (m) => {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y)) grid[y][x] = !grid[y][x];
  };
  let mask = forceMask ?? -1;
  if (mask < 0) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(m);
      drawFormat(m);
      const p = penalty(grid);
      if (p < best) {
        best = p;
        mask = m;
      }
      applyMask(m);
    }
  }
  applyMask(mask);
  drawFormat(mask);
  return { size, grid, version: v, mask };
}

// The standard penalty score: long runs, 2×2 blocks, finder-like patterns, dark balance.
function penalty(grid) {
  const n = grid.length;
  let score = 0;
  let dark = 0;
  const lines = [];
  for (let y = 0; y < n; y++) {
    let row = '';
    let col = '';
    for (let x = 0; x < n; x++) {
      row += grid[y][x] ? '1' : '0';
      col += grid[x][y] ? '1' : '0';
      if (grid[y][x]) dark++;
      if (
        x < n - 1 &&
        y < n - 1 &&
        grid[y][x] === grid[y][x + 1] &&
        grid[y][x] === grid[y + 1][x] &&
        grid[y][x] === grid[y + 1][x + 1]
      )
        score += 3;
    }
    lines.push(row, col);
  }
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/gu) ?? []) score += run.length - 2;
    const padded = `0000${line}0000`;
    for (const p of ['10111010000', '00001011101'])
      for (let k = padded.indexOf(p); k >= 0; k = padded.indexOf(p, k + 1)) score += 40;
  }
  const total = n * n;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const select = (id) => /** @type {HTMLSelectElement} */ ($(id));
const KINDS = { 'Text or link': 'text', 'Wi-Fi': 'wifi', Contact: 'contact' };
const NAMES = { text: 'Text', wifi: 'Wi-Fi', contact: 'Contact' };
const FIELDS = ['f-text', 'f-ssid', 'f-pass', 'f-sec', 'f-hidden'];
FIELDS.push('f-name', 'f-tel', 'f-email', 'f-org', 'f-url');
const DEFAULTS = {
  'f-text': 'https://dotpane.com',
  'f-ssid': 'Home',
  'f-sec': 'WPA',
  'f-name': 'Ada Lovelace',
  'f-tel': '+44 20 7946 0000',
  'f-email': 'ada@example.com',
  'f-org': 'Analytical Engines',
  'f-url': 'https://example.com',
};
const COLOUR = /^#[0-9a-f]{6}$/iu;
const MAX_SAVED = 30;
let kind = KINDS[String(dash.props.preset)] ?? 'text';
/** @type {any[]} */
let saved = [];
let svgText = '';
let payloadText = '';
let timer;

function values() {
  const out = {};
  for (const id of FIELDS) {
    const el = field(id);
    out[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

function fill(fields) {
  for (const id of FIELDS) {
    const el = field(id);
    const v = fields?.[id];
    if (el.type === 'checkbox') el.checked = v === true;
    else el.value = typeof v === 'string' ? v : (DEFAULTS[id] ?? '');
  }
  if (!['WPA', 'WEP', 'nopass'].includes(select('f-sec').value)) select('f-sec').value = 'WPA';
}

// Wi-Fi strings escape \ ; , : and " with a backslash; vCard values escape \ ; , and newlines.
const wifiEsc = (s) => s.replace(/([\\;,:"])/gu, '\\$1');
const cardEsc = (s) => s.replace(/([\\;,])/gu, '\\$1').replace(/\r?\n/gu, '\\n');

function payload() {
  const v = values();
  if (kind === 'wifi') {
    const ssid = String(v['f-ssid']);
    if (ssid === '') return '';
    let s = `WIFI:T:${v['f-sec']};S:${wifiEsc(ssid)};`;
    if (v['f-sec'] !== 'nopass') s += `P:${wifiEsc(String(v['f-pass']))};`;
    if (v['f-hidden']) s += 'H:true;';
    return `${s};`;
  }
  if (kind === 'contact') {
    const name = String(v['f-name']).trim();
    const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
    const parts = name.split(/\s+/u).filter(Boolean);
    const family = parts.length > 1 ? String(parts.pop()) : '';
    lines.push(`N:${cardEsc(family)};${cardEsc(parts.join(' '))};;;`, `FN:${cardEsc(name)}`);
    const add = (key, id) => {
      const val = String(v[id]).trim();
      if (val !== '') lines.push(`${key}:${cardEsc(val)}`);
    };
    add('ORG', 'f-org');
    add('TEL;TYPE=CELL', 'f-tel');
    add('EMAIL', 'f-email');
    add('URL', 'f-url');
    if (lines.length === 4 && name === '') return '';
    lines.push('END:VCARD');
    return lines.join('\r\n');
  }
  return String(v['f-text']);
}

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function pathFor(q, margin) {
  let d = '';
  for (let y = 0; y < q.size; y++)
    for (let x = 0; x < q.size; x++) {
      if (!q.grid[y][x]) continue;
      let w = 1;
      while (x + w < q.size && q.grid[y][x + w]) w++;
      d += `M${x + margin} ${y + margin}h${w}v1h-${w}z`;
      x += w;
    }
  return d;
}

function render() {
  for (const t of document.querySelectorAll('[role=tab]'))
    t.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (t).dataset.kind === kind));
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-for]')))
    el.hidden = el.dataset.for !== kind;
  const level = /** @type {'L'|'M'|'Q'|'H'} */ (select('level').value);
  const fg = field('fg').value;
  const bg = field('bg').value;
  const margin = Number(select('margin').value);
  const svg = $('qr');
  const msg = $('msg');
  svg.replaceChildren();
  msg.hidden = true;
  $('info').textContent = '';
  svgText = '';
  payloadText = payload();
  $('code').style.background = bg;
  const warn = [];
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  if ((hi + 0.05) / (lo + 0.05) < 3) warn.push('The colours are close: scanners may fail.');
  if (luminance(fg) > luminance(bg)) warn.push('Light-on-dark codes are not read by every app.');
  $('warn').hidden = warn.length === 0;
  $('warn').textContent = warn.join(' ');
  if (payloadText === '') {
    msg.hidden = false;
    msg.textContent = kind === 'wifi' ? 'Add the network name.' : 'Fill in the form.';
    return;
  }
  const bytes = new TextEncoder().encode(payloadText);
  const q = encodeQr(bytes, level);
  if (q === null) {
    msg.hidden = false;
    msg.textContent = `Too long: ${bytes.length} bytes. Level ${level} holds up to ${capacity(40, level)}.`;
    return;
  }
  const n = q.size + margin * 2;
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('aria-label', `${NAMES[kind]} QR code, version ${q.version}`);
  const rect = document.createElementNS(NS, 'rect');
  rect.setAttribute('width', String(n));
  rect.setAttribute('height', String(n));
  rect.setAttribute('fill', bg);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', pathFor(q, margin));
  path.setAttribute('fill', fg);
  svg.append(rect, path);
  const px = Number(select('px').value);
  svgText =
    `<svg xmlns="${NS}" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" ` +
    `shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="${bg}"/>` +
    `<path d="${path.getAttribute('d')}" fill="${fg}"/></svg>`;
  const left = capacity(q.version, level) - bytes.length;
  $('info').textContent =
    `${bytes.length} bytes · version ${q.version} · ${q.size}×${q.size} modules · ` +
    `level ${level} · ${left} bytes to spare in this size · ${(px / n).toFixed(1)} px a module`;
}

function settings() {
  return {
    level: select('level').value,
    fg: field('fg').value,
    bg: field('bg').value,
    margin: select('margin').value,
    px: select('px').value,
  };
}

function applySettings(s) {
  if (s === null || typeof s !== 'object') return;
  if (['L', 'M', 'Q', 'H'].includes(s.level)) select('level').value = s.level;
  if (COLOUR.test(String(s.fg))) field('fg').value = s.fg;
  if (COLOUR.test(String(s.bg))) field('bg').value = s.bg;
  if (['0', '2', '4', '6'].includes(String(s.margin))) select('margin').value = String(s.margin);
  if (['256', '512', '1024'].includes(String(s.px))) select('px').value = String(s.px);
}

// The draft leaves the Wi-Fi password out; it is stored only in codes you save.
function saveDraft() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const fields = values();
    delete fields['f-pass'];
    dash.storage
      .set('draft', { kind, fields, ...settings() })
      .catch((err) => dash.log('draft not saved:', err.code ?? err));
  }, 1000);
}

function storeSaved() {
  dash.storage.set('saved', saved).catch((err) => {
    status(`Not saved (${err.code ?? 'error'}).`);
  });
}

function status(text) {
  $('info').textContent = text;
}

function drawSaved() {
  const list = $('saved');
  if (saved.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Codes you save appear here.';
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(
    ...saved.map((item, i) => {
      const li = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'open';
      const name = document.createElement('span');
      name.textContent = item.label;
      const tag = document.createElement('small');
      tag.textContent = NAMES[item.kind];
      open.append(name, tag);
      open.addEventListener('click', () => {
        kind = item.kind;
        fill(item.fields);
        applySettings(item);
        field('label').value = item.label;
        render();
        saveDraft();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete ${item.label}`);
      let armed;
      del.addEventListener('click', () => {
        if (!armed) {
          del.textContent = 'Delete?';
          del.classList.add('armed');
          armed = setTimeout(() => {
            armed = undefined;
            del.textContent = '×';
            del.classList.remove('armed');
          }, 3000);
          return;
        }
        clearTimeout(armed);
        saved.splice(i, 1);
        storeSaved();
        drawSaved();
      });
      li.append(open, del);
      return li;
    }),
  );
}

async function copy(text, what) {
  const out = /** @type {HTMLTextAreaElement} */ ($('out'));
  out.hidden = true;
  if (text === '') return;
  try {
    await navigator.clipboard.writeText(text);
    status(`${what} copied.`);
  } catch {
    out.hidden = false;
    out.value = text;
    out.select();
    status('The browser blocked copying here: press Ctrl+C or ⌘C.');
  }
}

function cleanSaved(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((s) => s && typeof s === 'object' && NAMES[s.kind] && typeof s.label === 'string')
    .map((s) => {
      const fields = {};
      for (const id of FIELDS) {
        const v = s.fields?.[id];
        if (typeof v === 'string' || typeof v === 'boolean') fields[id] = v;
      }
      return { ...s, label: s.label.slice(0, 40), fields };
    })
    .slice(0, MAX_SAVED);
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    kind = t.dataset.kind;
    render();
    saveDraft();
  });
for (const el of document.querySelectorAll('input, select, textarea'))
  if (el.id !== 'label' && el.id !== 'out')
    el.addEventListener('input', () => {
      render();
      saveDraft();
    });
$('form').addEventListener('submit', (e) => e.preventDefault());
$('copy-svg').addEventListener('click', () => void copy(svgText, 'SVG'));
$('copy-text').addEventListener('click', () => void copy(payloadText, 'Text'));
$('save').addEventListener('click', () => {
  if (payloadText === '') return;
  const label =
    field('label').value.trim() ||
    (kind === 'wifi' ? field('f-ssid').value : '') ||
    (kind === 'contact' ? field('f-name').value : '') ||
    payloadText.slice(0, 30);
  const item = { label: label.slice(0, 40), kind, fields: values(), ...settings() };
  saved = [item, ...saved.filter((s) => s.label !== item.label)].slice(0, MAX_SAVED);
  storeSaved();
  drawSaved();
  status(`Saved as “${item.label}”.`);
});

/** @type {any} */
let draft;
try {
  draft = await dash.storage.get('draft');
  saved = cleanSaved(await dash.storage.get('saved'));
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
select('level').value = ['L', 'M', 'Q', 'H'].includes(String(dash.props.level))
  ? String(dash.props.level)
  : 'M';
select('margin').value = '4';
if (draft && typeof draft === 'object' && NAMES[draft.kind]) {
  kind = draft.kind;
  fill(draft.fields);
  applySettings(draft);
} else fill({});
dash.onProps((props) => {
  kind = KINDS[String(props.preset)] ?? kind;
  if (['L', 'M', 'Q', 'H'].includes(String(props.level)))
    select('level').value = String(props.level);
  render();
});
drawSaved();
render();
