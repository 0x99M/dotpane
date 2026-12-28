// Rolls dice with crypto.getRandomValues: the faces tumble for half a second, then settle on the
// result and the total. d6 dice show pips; the others show their number in their own shape.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];
const PIPS = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let count = 2;
let die = 'd6';
let rolling = false;

function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do window.crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

const sides = () => Number(die.slice(1));
const roll1 = () => randomInt(sides()) + 1;

function face(value) {
  const span = document.createElement('span');
  span.className = `die ${die}`;
  if (die === 'd6' && value !== null) {
    span.classList.add('pips');
    for (let i = 0; i < 9; i += 1) {
      const pip = document.createElement('i');
      if (PIPS[value].includes(i)) pip.className = 'on';
      span.append(pip);
    }
  } else {
    const b = document.createElement('b');
    b.textContent = value === null ? '?' : String(value);
    span.append(b);
  }
  return span;
}

function draw(values, settled) {
  $('tray').replaceChildren(...values.map(face));
  $('tray').classList.toggle('rolling', !settled);
}

function setup() {
  $('count').textContent = `${count} × ${die}`;
  $('less').disabled = count <= 1;
  $('more').disabled = count >= 12;
  $('die').value = die;
  draw(Array(count).fill(null), true);
  $('total').textContent = 'Press Roll';
}

function roll() {
  if (rolling) return;
  rolling = true;
  const result = Array.from({ length: count }, roll1);
  let frames = reduceMotion ? 0 : 8;
  const step = () => {
    if (frames > 0) {
      frames -= 1;
      draw(Array.from({ length: count }, roll1), false);
      setTimeout(step, 60);
      return;
    }
    draw(result, true);
    const sum = result.reduce((a, b) => a + b, 0);
    $('total').textContent = count === 1 ? `You rolled ${sum}` : `Total ${sum}`;
    rolling = false;
  };
  step();
}

function applyProps(props) {
  const n = Math.round(Number(props.count));
  count = Number.isFinite(n) ? Math.min(Math.max(n, 1), 12) : 2;
  die = DICE.includes(props.die) ? props.die : 'd6';
  setup();
}

$('die').replaceChildren(
  ...DICE.map((d) => {
    const option = document.createElement('option');
    option.textContent = d;
    return option;
  }),
);
$('die').addEventListener('change', (e) => {
  die = e.target.value;
  setup();
});
$('less').addEventListener('click', () => {
  count = Math.max(1, count - 1);
  setup();
});
$('more').addEventListener('click', () => {
  count = Math.min(12, count + 1);
  setup();
});
$('roll').addEventListener('click', roll);
$('tray').addEventListener('click', roll);
document.addEventListener('keydown', (e) => {
  if (
    (e.key === 'r' || e.key === ' ') &&
    !(/** @type {Element} */ (e.target).closest?.('button, select, input'))
  ) {
    e.preventDefault();
    roll();
  }
});
dash.onProps(applyProps);
applyProps(dash.props);
