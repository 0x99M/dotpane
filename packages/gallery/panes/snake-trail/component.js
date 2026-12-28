// The classic snake game on a dotted 16 × 16 board, drawn on a canvas. The loop starts only on
// Start or an arrow key, pauses when the pane is hidden or loses focus, and keeps the best score.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const N = 16;
const SPEEDS = { Slow: 180, Normal: 130, Fast: 90 };
const DIRS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
const KEYS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
/** @type {HTMLCanvasElement} */
const canvas = $('board');
const ctx = canvas.getContext ? canvas.getContext('2d') : null;

const stored = await dash.storage.get('best').catch(() => undefined);
let best =
  Number.isInteger(stored) && Number(stored) >= 0 && Number(stored) < 1e6 ? Number(stored) : 0;
let interval = SPEEDS.Normal;
let state = 'ready'; // ready | running | paused | over
let snake = [];
let dir = 'right';
let queue = [];
let food = { x: 0, y: 0 };
let score = 0;
let timer;
let pulse = 0;
let px = 0;

function reset() {
  const y = Math.floor(N / 2);
  snake = [
    { x: 5, y },
    { x: 4, y },
    { x: 3, y },
  ];
  dir = 'right';
  queue = [];
  score = 0;
  placeFood();
}

function placeFood() {
  const free = [];
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1)
      if (!snake.some((s) => s.x === x && s.y === y)) free.push({ x, y });
  food = free.length ? free[Math.floor(Math.random() * free.length)] : null;
}

function colour(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function render() {
  if (ctx === null || px <= 0) return;
  const c = px / N;
  ctx.clearRect(0, 0, px, px);
  ctx.fillStyle = colour('--dash-bg', '#f1f3f5');
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = colour('--dash-border', '#d5d9df');
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1) {
      ctx.beginPath();
      ctx.arc((x + 0.5) * c, (y + 0.5) * c, Math.max(1, c * 0.08), 0, Math.PI * 2);
      ctx.fill();
    }
  if (food) {
    const r = c * (pulse > 0 && !reduceMotion ? 0.42 : 0.32);
    ctx.fillStyle = '#e3f7a8';
    ctx.beginPath();
    ctx.arc((food.x + 0.5) * c, (food.y + 0.5) * c, r + c * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1c1f';
    ctx.beginPath();
    ctx.arc((food.x + 0.5) * c, (food.y + 0.5) * c, r * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // The trail: a thick ink line with a lime line inside it, through the segment centres.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [width, style] of [
    [0.78, '#1a1c1f'],
    [0.5, '#c9f24d'],
  ]) {
    ctx.strokeStyle = String(style);
    ctx.lineWidth = Number(width) * c;
    ctx.beginPath();
    snake.forEach((s, i) => {
      const x = (s.x + 0.5) * c;
      const y = (s.y + 0.5) * c;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (snake.length === 1) ctx.lineTo((snake[0].x + 0.5) * c + 0.01, (snake[0].y + 0.5) * c);
    ctx.stroke();
  }
  const head = snake[0];
  const [dx, dy] = DIRS[dir];
  const hx = (head.x + 0.5) * c;
  const hy = (head.y + 0.5) * c;
  ctx.fillStyle = state === 'over' ? '#b42318' : '#1a1c1f';
  ctx.beginPath();
  ctx.arc(hx, hy, c * 0.46, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#c9f24d';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(
      hx + dx * c * 0.18 - dy * side * c * 0.18,
      hy + dy * c * 0.18 + dx * side * c * 0.18,
      c * 0.08,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}

function fit() {
  const wrap = $('wrap');
  const size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
  px = size > 40 ? size : 200;
  const ratio = window.devicePixelRatio || 1;
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  canvas.width = Math.round(px * ratio);
  canvas.height = Math.round(px * ratio);
  if (ctx) ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  render();
}

function show() {
  $('score').textContent = `Score ${score}`;
  $('best').textContent = `Best ${best}`;
  const messages = {
    ready: 'Press Start or an arrow key',
    paused: 'Paused. Press Space or Resume',
  };
  if (state !== 'over') {
    $('message').hidden = state === 'running';
    $('message').textContent = messages[state] ?? '';
  }
  $('start').textContent = { ready: 'Start', running: 'Pause', paused: 'Resume', over: 'Again' }[
    state
  ];
  canvas.setAttribute('aria-label', `Snake board, ${snake.length} long, score ${score}`);
}

function over() {
  state = 'over';
  clearTimeout(timer);
  const record = score > best;
  if (record) {
    best = score;
    dash.storage.set('best', best).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  $('message').hidden = false;
  $('message').textContent = record
    ? `New best: ${score}! Press Start to play again`
    : `Game over with ${score}. Press Start to play again`;
  show();
  render();
}

function step() {
  const next = queue.shift();
  if (next) dir = next;
  const [dx, dy] = DIRS[dir];
  const head = { x: snake[0].x + dx, y: snake[0].y + dy };
  const eats = food !== null && head.x === food.x && head.y === food.y;
  const body = eats ? snake : snake.slice(0, -1);
  if (
    head.x < 0 ||
    head.y < 0 ||
    head.x >= N ||
    head.y >= N ||
    body.some((s) => s.x === head.x && s.y === head.y)
  ) {
    over();
    return;
  }
  snake = [head, ...body];
  pulse = Math.max(0, pulse - 1);
  if (eats) {
    score += 1;
    pulse = 2;
    placeFood();
    if (food === null) {
      over();
      return;
    }
  }
  show();
  render();
  timer = setTimeout(step, interval);
}

function go() {
  state = 'running';
  show();
  render();
  clearTimeout(timer);
  timer = setTimeout(step, interval);
}

// A new round, heading the way of the key that started it (except back into its own tail).
function start(name) {
  reset();
  if (name && name !== 'left') dir = name;
  go();
}

function pause() {
  if (state !== 'running') return;
  state = 'paused';
  clearTimeout(timer);
  show();
}

function toggle() {
  if (state === 'running') pause();
  else if (state === 'paused') go();
  else start(null);
}

function turn(name) {
  if (state === 'ready' || state === 'over') {
    start(name);
    return;
  }
  const last = queue.length ? queue[queue.length - 1] : dir;
  const [lx, ly] = DIRS[last];
  const [nx, ny] = DIRS[name];
  const reverse = lx + nx === 0 && ly + ny === 0;
  if (!reverse && last !== name && queue.length < 2) queue.push(name);
  if (state === 'paused') go();
}

$('start').addEventListener('click', toggle);
for (const b of document.querySelectorAll('.pad button'))
  b.addEventListener('click', () => turn(b.getAttribute('data-dir') ?? 'up'));
document.addEventListener('keydown', (e) => {
  const name = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (name) {
    e.preventDefault();
    turn(name);
    return;
  }
  const onButton = /** @type {Element} */ (e.target).closest?.('button');
  if ((e.key === ' ' || e.key === 'p' || e.key === 'P') && !onButton) {
    e.preventDefault();
    toggle();
  }
});
let swipe = null;
canvas.addEventListener('pointerdown', (e) => {
  swipe = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', (e) => {
  if (swipe === null) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  swipe = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) {
    if (state !== 'running') toggle();
    return;
  }
  if (Math.abs(dx) > Math.abs(dy)) turn(dx > 0 ? 'right' : 'left');
  else turn(dy > 0 ? 'down' : 'up');
});
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
window.addEventListener('resize', fit);
dash.onResize(() => fit());

function applyProps(props) {
  interval = SPEEDS[String(props.speed)] ?? SPEEDS.Normal;
}
dash.onProps(applyProps);
applyProps(dash.props);
reset();
fit();
show();
