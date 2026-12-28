// A 13 by 8 drawing grid with four inks. The drawing is kept in dash.storage as one string
// with a character a cell: '.' for an empty cell, or the number of its ink.
const W = 13;
const H = 8;
const INKS = [
  { name: 'Black', color: '#1a1c1f' },
  { name: 'Lime', color: '#c9f24d' },
  { name: 'Blue', color: '#6d9bff' },
  { name: 'Violet', color: '#b79cff' },
];
const grid = document.getElementById('grid');
const saved = await dash.storage.get('pixels').catch(() => undefined);
const valid = typeof saved === 'string' && new RegExp(`^[.0-3]{${W * H}}$`).test(saved);
const pixels = (valid ? saved : '.'.repeat(W * H)).split('');
let ink = '0';
let brush = '0'; // what a drag paints: the ink, or '.' when it started on a cell of that ink
let cursor = 0;
let painting = false;
let timer;

const cells = pixels.map(() => grid.appendChild(document.createElement('span')));
cells.forEach((cell, i) => {
  cell.className = 'cell';
  show(i);
});

function show(i) {
  cells[i].style.background = pixels[i] === '.' ? '' : INKS[Number(pixels[i])].color;
}

// Save a second after the last stroke, which keeps well under 60 writes a minute.
function paint(i, value) {
  pixels[i] = value;
  show(i);
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('pixels', pixels.join(''))
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function moveCursor(i) {
  cells[cursor].classList.remove('cursor');
  cursor = i;
  cells[cursor].classList.add('cursor');
}

function cellAt(e) {
  const under = document.elementFromPoint(e.clientX, e.clientY);
  return cells.findIndex((cell) => cell === under);
}

grid.addEventListener('pointerdown', (e) => {
  const i = cellAt(e);
  if (i < 0) return;
  painting = true;
  brush = pixels[i] === ink ? '.' : ink;
  paint(i, brush);
  moveCursor(i);
});
grid.addEventListener('pointermove', (e) => {
  const i = cellAt(e);
  if (painting && i >= 0 && pixels[i] !== brush) paint(i, brush);
});
for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
  grid.addEventListener(end, () => (painting = false));
}

grid.addEventListener('focus', () => moveCursor(cursor));
grid.addEventListener('keydown', (e) => {
  const x = cursor % W;
  const y = Math.floor(cursor / W);
  const moves = {
    ArrowLeft: x > 0 ? cursor - 1 : cursor,
    ArrowRight: x < W - 1 ? cursor + 1 : cursor,
    ArrowUp: y > 0 ? cursor - W : cursor,
    ArrowDown: y < H - 1 ? cursor + W : cursor,
  };
  if (e.key in moves) moveCursor(moves[e.key]);
  else if (e.key === ' ' || e.key === 'Enter') paint(cursor, pixels[cursor] === ink ? '.' : ink);
  else return;
  e.preventDefault();
});

document.getElementById('clear').addEventListener('click', () => {
  pixels.forEach((_, i) => paint(i, '.'));
});

const inks = document.getElementById('inks');
INKS.forEach(({ name, color }, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-pressed', String(i === 0));
  button.innerHTML = `<span style="background: ${color}"></span>`;
  button.addEventListener('click', () => {
    ink = String(i);
    for (const b of inks.children) b.setAttribute('aria-pressed', String(b === button));
  });
  inks.append(button);
});
