// A QR code for the text you type, made in the pane: UTF-8 bytes in byte mode, error correction
// L or M, the smallest version that fits and the mask with the lowest penalty, drawn as SVG.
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
const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('text'));
const svg = document.getElementById('qr');
const msg = document.getElementById('msg');
const info = document.getElementById('info');
/** @returns {'L' | 'M'} */
const levelFrom = (props) => (props.level === 'L' ? 'L' : 'M');
let level = levelFrom(dash.props);
let timer;

// One path for all dark modules: a rectangle for each run in a row, after the margin.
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

function show(text) {
  msg.hidden = true;
  svg.replaceChildren();
  info.textContent = '';
  if (text === '') {
    msg.hidden = false;
    msg.textContent = 'Type something to make a code.';
    return;
  }
  const bytes = new TextEncoder().encode(text);
  const q = encodeQr(bytes, level);
  if (q === null) {
    msg.hidden = false;
    msg.textContent = `Too long: ${bytes.length} bytes. Level ${level} holds up to ${capacity(40, level)}.`;
    return;
  }
  const n = q.size + 8;
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute(
    'aria-label',
    `QR code for ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`,
  );
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', pathFor(q, 4));
  path.setAttribute('fill', '#000');
  svg.append(path);
  const s = bytes.length === 1 ? '' : 's';
  info.textContent = `${bytes.length} byte${s} · version ${q.version} · ${q.size}×${q.size} · level ${level}`;
}

// Keep the text a second after the last key, well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('text', input.value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

let stored;
try {
  stored = await dash.storage.get('text');
} catch (err) {
  dash.log('could not read the text:', err.code ?? err);
}
input.value = typeof stored === 'string' ? stored : String(dash.props.text ?? '');
input.addEventListener('input', () => {
  show(input.value);
  save();
});
dash.onProps((props) => {
  level = levelFrom(props);
  show(input.value);
});
show(input.value);
