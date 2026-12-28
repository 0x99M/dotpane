// A pomodoro timer with a task name per session, a long break after every 4th, a log of
// sessions in dash.storage and a chart of focus hours over the last 7 days. No network.
const DAY = 86400000;
const SVG = 'http://www.w3.org/2000/svg';
const C = 2 * Math.PI * 52;
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const ring = document.getElementById('ring');
const time = document.getElementById('time');
const task = /** @type {HTMLInputElement} */ (document.getElementById('task'));
const startBtn = document.getElementById('start');
const status = document.getElementById('status');
const chart = document.getElementById('chart');
const logList = document.getElementById('log');
const NAMES = { focus: 'Focus', short: 'Break', long: 'Long break' };

let cfg = { focus: 25, short: 5, long: 15, every: 4, auto: false, goal: 4 };
const savedLog = await dash.storage.get('log').catch(() => undefined);
/** @type {{ at: string, min: number, task: string }[]} */
let log = Array.isArray(savedLog)
  ? savedLog.filter((s) => s && Number.isFinite(Date.parse(s.at)) && Number.isFinite(s.min))
  : [];
const savedState = await dash.storage.get('state').catch(() => undefined);
let state = {
  mode: 'focus',
  left: 25 * 60000,
  endAt: 0,
  cycle: 0, // focus sessions finished since the last long break
  started: 0, // when this focus session first started
  ...(savedState && typeof savedState === 'object' ? savedState : {}),
};
if (!Object.hasOwn(NAMES, state.mode)) state.mode = 'focus';
for (const key of ['left', 'endAt', 'cycle', 'started'])
  if (!Number.isFinite(state[key])) state[key] = key === 'left' ? 25 * 60000 : 0;
let timer;

const length = (mode) => cfg[mode] * 60000;
const midnight = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const hours = (min) => (min >= 60 ? `${(min / 60).toFixed(1)} h` : `${Math.round(min)} min`);

function clock(ms) {
  const s = Math.max(Math.ceil(ms / 1000), 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function saveState() {
  dash.storage.set('state', state).catch((err) => dash.log('state not saved:', err.code ?? err));
}

function record(minutes) {
  if (minutes < 1) return;
  log.push({
    at: new Date(state.started || Date.now()).toISOString(),
    min: Math.round(minutes * 10) / 10,
    task: task.value.trim().slice(0, 60) || 'Untitled',
  });
  const keep = midnight(Date.now()) - 60 * DAY;
  log = log.filter((s) => Date.parse(s.at) >= keep).slice(-500);
  dash.storage.set('log', log).catch((err) => {
    status.textContent = 'Session not saved, storage is busy.';
    dash.log('log not saved:', err.code ?? err);
  });
  renderStats();
}

function next(finished) {
  if (state.mode === 'focus') {
    if (finished) state.cycle += 1;
    state.mode = state.cycle >= cfg.every ? 'long' : 'short';
    if (state.mode === 'long') state.cycle = 0;
  } else {
    state.mode = 'focus';
  }
  state.left = length(state.mode);
  state.started = 0;
  state.endAt = cfg.auto ? Date.now() + state.left : 0;
  if (state.endAt && state.mode === 'focus') state.started = Date.now();
  saveState();
}

function renderTimer() {
  const ms = state.endAt ? state.endAt - Date.now() : state.left;
  const share = 1 - Math.max(ms, 0) / length(state.mode);
  ring.style.strokeDasharray = `${C * share} ${C}`;
  ring.style.opacity = share > 0 ? '1' : '0'; // a round cap would show a dot at zero
  time.textContent = clock(ms);
  pane.dataset.mode = state.mode;
  document.getElementById('mode').textContent = NAMES[state.mode];
  document.getElementById('cycle').textContent =
    state.mode === 'focus'
      ? `Session ${state.cycle + 1} of ${cfg.every}`
      : state.mode === 'long'
        ? 'Long break'
        : `${cfg.every - state.cycle} to the long break`;
  startBtn.textContent = state.endAt
    ? 'Pause'
    : state.left < length(state.mode)
      ? 'Resume'
      : 'Start';
}

function renderStats() {
  const today = midnight(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => ({ from: today - (6 - i) * DAY, min: 0 }));
  for (const s of log) {
    const day = days.find((d) => d.from === midnight(Date.parse(s.at)));
    if (day) day.min += s.min;
  }
  const W = 280;
  const H = 110;
  const max = Math.max(cfg.goal * 60, ...days.map((d) => d.min), 60);
  const y = (min) => H - (min / max) * (H - 8);
  const nodes = [];
  days.forEach((d, i) => {
    const bw = W / 7;
    const h = H - y(d.min);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * bw + 6));
    r.setAttribute('y', String(H - Math.max(h, 1.5)));
    r.setAttribute('width', String(bw - 12));
    r.setAttribute('height', String(Math.max(h, 1.5)));
    r.setAttribute('class', d.from === today ? 'today' : 'bar');
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * bw + bw / 2));
    t.setAttribute('y', String(H + 13));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = new Date(d.from).toLocaleDateString('en-GB', { weekday: 'short' });
    nodes.push(r, t);
  });
  const goal = document.createElementNS(SVG, 'line');
  goal.setAttribute('x1', '0');
  goal.setAttribute('x2', String(W));
  goal.setAttribute('y1', String(y(cfg.goal * 60)));
  goal.setAttribute('y2', String(y(cfg.goal * 60)));
  goal.setAttribute('class', 'goal');
  const goalText = document.createElementNS(SVG, 'text');
  goalText.setAttribute('x', String(W));
  goalText.setAttribute('y', String(y(cfg.goal * 60) - 3));
  goalText.setAttribute('text-anchor', 'end');
  goalText.textContent = `Goal ${cfg.goal} h`;
  nodes.push(goal, goalText);
  chart.setAttribute('viewBox', `0 0 ${W} ${H + 16}`);
  chart.setAttribute(
    'aria-label',
    `Focus per day, last 7 days: ${days.map((d) => hours(d.min)).join(', ')}. Goal ${cfg.goal} h.`,
  );
  chart.replaceChildren(...nodes);

  const week = days.reduce((sum, d) => sum + d.min, 0);
  document.getElementById('today').textContent = hours(days[6].min);
  document.getElementById('week').textContent = hours(week);
  const mine = log.filter((s) => midnight(Date.parse(s.at)) === today).reverse();
  document.getElementById('nolog').hidden = mine.length > 0;
  logList.replaceChildren(
    ...mine.map((s) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="t"></span><span class="name"></span><span class="m"></span>';
      const [t, name, m] = li.children;
      t.textContent = new Date(s.at).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      });
      name.textContent = s.task;
      m.textContent = hours(s.min);
      return li;
    }),
  );
}

function tick() {
  clearTimeout(timer);
  if (state.endAt && Date.now() >= state.endAt) {
    if (state.mode === 'focus') {
      record(cfg.focus);
      status.textContent = 'Focus done. Take a break.';
    } else status.textContent = 'Break over. Pick the next task.';
    next(true);
  }
  renderTimer();
  if (state.endAt) timer = setTimeout(tick, 250);
}

startBtn.addEventListener('click', () => {
  if (state.endAt) {
    state.left = state.endAt - Date.now();
    state.endAt = 0;
  } else {
    state.endAt = Date.now() + state.left;
    if (state.mode === 'focus' && !state.started) state.started = Date.now();
    status.textContent = '';
  }
  saveState();
  tick();
});
document.getElementById('reset').addEventListener('click', () => {
  state.left = length(state.mode);
  state.endAt = 0;
  state.started = 0;
  saveState();
  tick();
});
document.getElementById('skip').addEventListener('click', () => {
  // Skipping a focus session still logs the minutes already spent on it.
  if (state.mode === 'focus') {
    const left = state.endAt ? state.endAt - Date.now() : state.left;
    record((length('focus') - left) / 60000);
  }
  status.textContent = '';
  next(false);
  tick();
});

function settings(props) {
  const num = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d;
  };
  const before = length(state.mode);
  cfg = {
    focus: num(props.focusMinutes, 25, 1, 180),
    short: num(props.breakMinutes, 5, 1, 60),
    long: num(props.longBreakMinutes, 15, 1, 120),
    every: Math.round(num(props.longBreakEvery, 4, 2, 12)),
    auto: props.autoStart === true,
    goal: num(props.dailyGoalHours, 4, 0.5, 16),
  };
  if (!state.endAt && state.left === before) state.left = length(state.mode);
  state.left = Math.min(state.left, length(state.mode));
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  renderStats();
  tick();
});
renderStats();
tick();
