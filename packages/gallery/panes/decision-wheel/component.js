// Spins an SVG wheel of the options in the props. The winner is drawn first with
// crypto.getRandomValues; the wheel then turns to land on it with a CSS transition.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const FILLS = ['#c9f24d', '#e3f7a8', '#1a1c1f', '#ffffff'];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wheel = $('wheel');
let options = [];
let rotation = 0;
let spinning = false;

function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do window.crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

// Angles are degrees clockwise from the top, where the pointer is.
const point = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
};

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Neighbouring slices never share a colour, including the last and the first.
function fillFor(i, n) {
  if (n > 1 && i === n - 1 && i % FILLS.length === 0) return FILLS[2];
  return FILLS[i % FILLS.length];
}

function draw() {
  const n = options.length;
  const seg = 360 / n;
  wheel.replaceChildren(
    ...options.flatMap((label, i) => {
      const fill = fillFor(i, n);
      const shape =
        n === 1
          ? svg('circle', { r: 100, fill })
          : svg('path', {
              d: `M 0 0 L ${point(i * seg, 100)} A 100 100 0 ${seg > 180 ? 1 : 0} 1 ${point((i + 1) * seg, 100)} Z`,
              fill,
            });
      shape.setAttribute('class', 'slice');
      const mid = i * seg + seg / 2;
      const text = svg('text', {
        transform: `rotate(${mid}) translate(0 -58) rotate(-90)`,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        fill: fill === '#1a1c1f' ? '#ffffff' : '#1a1c1f',
        'font-size': n > 10 ? 9 : 12,
      });
      text.textContent = label.length > 14 ? `${label.slice(0, 13)}…` : label;
      return [shape, text];
    }),
  );
}

function spin() {
  if (spinning || options.length === 0) return;
  spinning = true;
  $('spin').disabled = true;
  $('result').textContent = 'Spinning…';
  const n = options.length;
  const seg = 360 / n;
  const pick = randomInt(n);
  // A spot well inside the winning slice, then whole turns plus the way back to the pointer.
  const target = pick * seg + seg * (0.15 + (randomInt(1000) / 1000) * 0.7);
  const back = (((-target - rotation) % 360) + 360) % 360;
  rotation += (reduceMotion ? 0 : 5 * 360) + back;
  wheel.style.transitionDuration = reduceMotion ? '0s' : '4s';
  wheel.style.transform = `rotate(${rotation}deg)`;
  setTimeout(
    () => {
      $('result').textContent = options[pick];
      $('result').classList.add('won');
      $('spin').disabled = false;
      spinning = false;
    },
    reduceMotion ? 50 : 4100,
  );
}

function applyProps(props) {
  const list = Array.isArray(props.options) ? props.options : [];
  options = list
    .map((o) => String(o).trim())
    .filter(Boolean)
    .slice(0, 24);
  const title = String(props.title ?? '').trim();
  $('title').textContent = title || 'Spin to decide';
  $('result').classList.remove('won');
  $('result').textContent = options.length === 0 ? 'Add options in the settings' : 'Press Spin';
  $('spin').disabled = options.length === 0;
  draw();
}

$('spin').addEventListener('click', () => {
  $('result').classList.remove('won');
  spin();
});
$('svg').addEventListener('click', spin);
dash.onProps(applyProps);
applyProps(dash.props);
