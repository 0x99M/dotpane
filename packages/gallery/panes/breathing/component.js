// Guides box breathing: a dot walks round a square, one side per phase, while a circle fills
// on the in-breath and empties on the out-breath. requestAnimationFrame drives it locally.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const PHASES = ['Breathe in', 'Hold', 'Breathe out', 'Hold'];
const CORNERS = [
  [10, 110],
  [10, 10],
  [110, 10],
  [110, 110],
];
let side = 4; // seconds per phase
let running = false;
let start = 0;
let frame = 0;

function radius(phase, t) {
  if (phase === 0) return 18 + 22 * t;
  if (phase === 1) return 40;
  if (phase === 2) return 40 - 22 * t;
  return 18;
}

function render(now) {
  const elapsed = (now - start) / 1000;
  const phase = Math.floor(elapsed / side) % 4;
  const t = (elapsed % side) / side; // 0..1 through the phase
  const eased = 0.5 - Math.cos(Math.PI * t) / 2;
  const [x1, y1] = CORNERS[phase];
  const [x2, y2] = CORNERS[(phase + 1) % 4];
  $('dot').setAttribute('cx', String(x1 + (x2 - x1) * t));
  $('dot').setAttribute('cy', String(y1 + (y2 - y1) * t));
  $('lung').setAttribute('r', String(radius(phase, eased)));
  for (let i = 0; i < 4; i += 1) $(`side-${i}`).classList.toggle('on', i === phase);
  $('count').textContent = String(Math.ceil(side - (elapsed % side)));
  if ($('phase').textContent !== PHASES[phase]) $('phase').textContent = PHASES[phase];
  $('cycles').textContent = `Round ${Math.floor(elapsed / (side * 4)) + 1}`;
  frame = requestAnimationFrame(render);
}

function stop(message) {
  running = false;
  cancelAnimationFrame(frame);
  $('toggle').textContent = 'Start';
  $('phase').textContent = message;
  $('count').textContent = '';
  $('lung').setAttribute('r', '18');
  $('dot').setAttribute('cx', '10');
  $('dot').setAttribute('cy', '110');
  for (let i = 0; i < 4; i += 1) $(`side-${i}`).classList.remove('on');
}

$('toggle').addEventListener('click', () => {
  if (running) return stop('Nicely done');
  running = true;
  start = performance.now();
  $('toggle').textContent = 'Stop';
  frame = requestAnimationFrame(render);
});

function applyProps(props) {
  const n = Number(props.seconds);
  side = Number.isFinite(n) ? Math.min(Math.max(n, 2), 10) : 4;
  $('cycles').textContent = `${side}-${side}-${side}-${side}`;
  if (running) start = performance.now();
}
dash.onProps(applyProps);
applyProps(dash.props);
stop('Ready when you are');
$('cycles').textContent = `${side}-${side}-${side}-${side}`;
