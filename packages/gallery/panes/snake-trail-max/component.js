// Snake with speeds, board sizes, solid or wrap-around edges, obstacle layouts and bonus seeds,
// drawn on a canvas. The loop starts only on Start or an arrow key and pauses when the pane is
// hidden or loses focus. The ten best rounds and a games-played count live in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SPEEDS = { Relaxed: 190, Normal: 140, Quick: 105, Frantic: 75 };
const BOARDS = { Small: 14, Medium: 18, Large: 24 };
const EDGES = ['Solid', 'Wrap'];
const LAYOUTS = ['None', 'Pillars', 'Box', 'Rocks'];
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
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
const BONUS_STEPS = 40;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
/** @type {HTMLCanvasElement} */
const canvas = $('board');
const ctx = canvas.getContext ? canvas.getContext('2d') : null;

const saved = /** @type {any} */ (await dash.storage.get('arena').catch(() => undefined));
let played = Number.isInteger(saved?.played) && saved.played >= 0 ? saved.played : 0;
let scores = Array.isArray(saved?.scores)
  ? saved.scores
      .filter(
        (s) =>
          Number.isInteger(s?.s) &&
          s.s >= 0 &&
          typeof s.setup === 'string' &&
          s.setup.length <= 60 &&
          Number.isFinite(s.at),
      )
      .sort((a, b) => b.s - a.s)
      .slice(0, 10)
  : [];

const setup = { speed: 'Normal', board: 'Medium', edges: 'Solid', layout: 'None', speedUp: true };
let N = 18;
let state = 'ready'; // ready | running | paused | over
let snake = [];
let dir = 'right';
let queue = [];
let walls = new Set();
let food = null;
let bonus = null; // { x, y, left }
let score = 0;
let seeds = 0;
let ms = 0;
let interval = SPEEDS.Normal;
let timer;
let px = 0;
let freshAt = 0;

const key = (x, y) => `${x},${y}`;
const onSnake = (x, y) => snake.some((s) => s.x === x && s.y === y);

function buildWalls() {
  const w = new Set();
  const mid = Math.floor(N / 2);
  const add = (x, y) => {
    // Keep the starting row and the cells around it clear.
    if (Math.abs(y - mid) <= 1 && x <= 8) return;
    w.add(key(x, y));
  };
  if (setup.layout === 'Pillars') {
    for (const fx of [0.25, 0.75])
      for (const fy of [0.25, 0.75]) {
        const x = Math.floor(N * fx) - 1;
        const y = Math.floor(N * fy) - 1;
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ])
          add(x + dx, y + dy);
      }
  } else if (setup.layout === 'Box') {
    const lo = 2;
    const hi = N - 3;
    const door = (i) => Math.abs(i - (N - 1) / 2) < 1.6;
    for (let i = lo; i <= hi; i += 1) {
      if (door(i)) continue;
      add(i, lo);
      add(i, hi);
      add(lo, i);
      add(hi, i);
    }
  } else if (setup.layout === 'Rocks') {
    const count = Math.round(N * N * 0.05);
    for (let tries = 0; w.size < count && tries < 2000; tries += 1)
      add(Math.floor(Math.random() * N), Math.floor(Math.random() * N));
  }
  return w;
}

function freeCell() {
  const free = [];
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1)
      if (
        !walls.has(key(x, y)) &&
        !onSnake(x, y) &&
        !(food && food.x === x && food.y === y) &&
        !(bonus && bonus.x === x && bonus.y === y)
      )
        free.push({ x, y });
  return free.length ? free[Math.floor(Math.random() * free.length)] : null;
}

function reset() {
  N = BOARDS[setup.board];
  const y = Math.floor(N / 2);
  snake = [
    { x: 5, y },
    { x: 4, y },
    { x: 3, y },
  ];
  dir = 'right';
  queue = [];
  walls = buildWalls();
  food = null;
  bonus = null;
  food = freeCell();
  score = 0;
  seeds = 0;
  ms = 0;
  interval = SPEEDS[setup.speed];
}

function colour(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function disc(x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function render() {
  if (ctx === null || px <= 0) return;
  const c = px / N;
  const mid = (v) => (v + 0.5) * c;
  ctx.clearRect(0, 0, px, px);
  ctx.fillStyle = colour('--dash-bg', '#f1f3f5');
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = colour('--dash-border', '#d5d9df');
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1) disc(mid(x), mid(y), Math.max(1, c * 0.08));
  if (setup.edges === 'Solid') {
    ctx.strokeStyle = '#1a1c1f';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, px - 3, px - 3);
  } else {
    ctx.strokeStyle = colour('--dash-border', '#d5d9df');
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, px - 2, px - 2);
    ctx.setLineDash([]);
  }
  ctx.fillStyle = '#1a1c1f';
  for (const w of walls) {
    const [x, y] = w.split(',').map(Number);
    ctx.fillRect(x * c + c * 0.08, y * c + c * 0.08, c * 0.84, c * 0.84);
  }
  if (food) {
    ctx.fillStyle = '#e3f7a8';
    disc(mid(food.x), mid(food.y), c * 0.42);
    ctx.fillStyle = '#1a1c1f';
    disc(mid(food.x), mid(food.y), c * 0.2);
  }
  if (bonus) {
    const r = c * 0.46;
    ctx.fillStyle = '#c9f24d';
    ctx.strokeStyle = '#1a1c1f';
    ctx.lineWidth = Math.max(1.5, c * 0.08);
    ctx.beginPath();
    ctx.moveTo(mid(bonus.x), mid(bonus.y) - r);
    ctx.lineTo(mid(bonus.x) + r, mid(bonus.y));
    ctx.lineTo(mid(bonus.x), mid(bonus.y) + r);
    ctx.lineTo(mid(bonus.x) - r, mid(bonus.y));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (!reduceMotion) {
      ctx.strokeStyle = '#3f5800';
      ctx.beginPath();
      ctx.arc(
        mid(bonus.x),
        mid(bonus.y),
        c * 0.62,
        -Math.PI / 2,
        -Math.PI / 2 + (Math.PI * 2 * bonus.left) / BONUS_STEPS,
      );
      ctx.stroke();
    }
  }
  // The trail: an ink line with a lime line inside, broken where it wraps across an edge.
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
      const prev = snake[i - 1];
      const jump = prev && Math.abs(prev.x - s.x) + Math.abs(prev.y - s.y) > 1;
      if (i === 0 || jump) ctx.moveTo(mid(s.x), mid(s.y));
      else ctx.lineTo(mid(s.x), mid(s.y));
    });
    ctx.stroke();
  }
  const head = snake[0];
  const [dx, dy] = DIRS[dir];
  ctx.fillStyle = state === 'over' ? '#b42318' : '#1a1c1f';
  disc(mid(head.x), mid(head.y), c * 0.46);
  ctx.fillStyle = '#c9f24d';
  for (const side of [-1, 1])
    disc(
      mid(head.x) + dx * c * 0.18 - dy * side * c * 0.18,
      mid(head.y) + dy * c * 0.18 + dx * side * c * 0.18,
      c * 0.08,
    );
}

function fit() {
  const wrap = $('wrap');
  const size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
  px = size > 40 ? size : 240;
  const ratio = window.devicePixelRatio || 1;
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  canvas.width = Math.round(px * ratio);
  canvas.height = Math.round(px * ratio);
  if (ctx) ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  render();
}

function clock(secs) {
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function show() {
  $('score').textContent = `Score ${score}`;
  $('length').textContent = `Length ${snake.length}`;
  $('time').textContent = clock(Math.floor(ms / 1000));
  if (state === 'ready' || state === 'paused') {
    $('message').hidden = false;
    $('message').textContent =
      state === 'ready' ? 'Press Start or an arrow key' : 'Paused. Press Space or Resume';
  } else if (state === 'running') $('message').hidden = true;
  $('start').textContent = { ready: 'Start', running: 'Pause', paused: 'Resume', over: 'Again' }[
    state
  ];
  canvas.setAttribute('aria-label', `Snake board, ${N} by ${N}, length ${snake.length}`);
}

function setupText() {
  return `${setup.speed}, ${setup.board}, ${setup.edges}, ${setup.layout}${setup.speedUp ? ', faster' : ''}`;
}

function drawScores() {
  $('played').textContent = played ? `· ${played} played` : '';
  $('none').hidden = scores.length > 0;
  $('scores').replaceChildren(
    ...scores.map((s, i) => {
      const tr = document.createElement('tr');
      if (s.at === freshAt) tr.className = 'fresh';
      const date = new Date(s.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      for (const text of [String(i + 1), String(s.s), s.setup, date]) {
        const td = document.createElement('td');
        td.textContent = text;
        if (text === s.setup) td.title = s.setup;
        tr.append(td);
      }
      return tr;
    }),
  );
}

function over(won) {
  state = 'over';
  clearTimeout(timer);
  played += 1;
  const rank = scores.filter((s) => s.s >= score).length;
  if (score > 0 && rank < 10) {
    freshAt = Date.now();
    scores = [...scores, { s: score, setup: setupText(), at: freshAt }]
      .sort((a, b) => b.s - a.s || a.at - b.at)
      .slice(0, 10);
  }
  dash.storage
    .set('arena', { played, scores })
    .catch((err) => dash.log('not saved:', err.code ?? err));
  $('message').hidden = false;
  let text = won ? `The board is full! ${score} points` : `Game over with ${score}`;
  if (score > 0 && rank === 0) text = `New record: ${score}!`;
  else if (score > 0 && rank < 10) text += `, number ${rank + 1} in your top ten`;
  $('message').textContent = text;
  show();
  render();
  drawScores();
}

function step() {
  const next = queue.shift();
  if (next) dir = next;
  const [dx, dy] = DIRS[dir];
  let x = snake[0].x + dx;
  let y = snake[0].y + dy;
  if (setup.edges === 'Wrap') {
    x = (x + N) % N;
    y = (y + N) % N;
  }
  const eats = food !== null && x === food.x && y === food.y;
  const gets = bonus !== null && x === bonus.x && y === bonus.y;
  const body = eats ? snake : snake.slice(0, -1);
  if (
    x < 0 ||
    y < 0 ||
    x >= N ||
    y >= N ||
    walls.has(key(x, y)) ||
    body.some((s) => s.x === x && s.y === y)
  ) {
    over(false);
    return;
  }
  snake = [{ x, y }, ...body];
  ms += interval;
  if (bonus) {
    bonus.left -= 1;
    if (gets) score += 5;
    if (gets || bonus.left <= 0) bonus = null;
  }
  if (eats) {
    score += 1;
    seeds += 1;
    if (setup.speedUp) interval = Math.max(55, interval - 3);
    food = freeCell();
    if (seeds % 5 === 0 && bonus === null) {
      const cell = freeCell();
      if (cell) bonus = { ...cell, left: BONUS_STEPS };
    }
    if (food === null) {
      over(true);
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

// A new setup ends the round in play and shows the new board.
function newBoard() {
  clearTimeout(timer);
  state = 'ready';
  reset();
  show();
  render();
}

function options(select, list, value) {
  select.replaceChildren(
    ...list.map((v) => {
      const o = document.createElement('option');
      o.textContent = v;
      return o;
    }),
  );
  select.value = value;
}

$('start').addEventListener('click', toggle);
for (const b of document.querySelectorAll('.pad button'))
  b.addEventListener('click', () => turn(b.getAttribute('data-dir') ?? 'up'));
document.addEventListener('keydown', (e) => {
  const target = /** @type {Element} */ (e.target);
  if (target.closest?.('select, input')) return;
  const name = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (name) {
    e.preventDefault();
    turn(name);
    return;
  }
  if ((e.key === ' ' || e.key === 'p' || e.key === 'P') && !target.closest?.('button')) {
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
const fields = { speed: 'speed', boardSize: 'board', edges: 'edges', layout: 'layout' };
for (const [id, field] of Object.entries(fields))
  $(id).addEventListener('change', () => {
    setup[field] = $(id).value;
    newBoard();
  });
$('speedUp').addEventListener('change', () => {
  setup.speedUp = $('speedUp').checked;
  newBoard();
});
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
window.addEventListener('resize', fit);
dash.onResize(() => fit());

function pick(value, list, fallback) {
  const v = String(value);
  return list.includes(v) ? v : fallback;
}

function applyProps(props) {
  setup.speed = pick(props.speed, Object.keys(SPEEDS), 'Normal');
  setup.board = pick(props.board, Object.keys(BOARDS), 'Medium');
  setup.edges = pick(props.edges, EDGES, 'Solid');
  setup.layout = pick(props.layout, LAYOUTS, 'None');
  setup.speedUp = props.speedUp !== false;
  options($('speed'), Object.keys(SPEEDS), setup.speed);
  options($('boardSize'), Object.keys(BOARDS), setup.board);
  options($('edges'), EDGES, setup.edges);
  options($('layout'), LAYOUTS, setup.layout);
  $('speedUp').checked = setup.speedUp;
  newBoard();
  fit();
}
dash.onProps(applyProps);
applyProps(dash.props);
drawScores();
