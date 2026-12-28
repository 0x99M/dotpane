// A pomodoro timer: focus, then a break, with start/pause, reset and skip. Lengths come from
// the props. It needs no network; it counts against the clock so it does not drift.
const ring = document.getElementById('ring');
const time = document.getElementById('time');
const modeEl = document.getElementById('mode');
const countEl = document.getElementById('count');
const startBtn = document.getElementById('start');
const status = document.getElementById('status');
const C = 2 * Math.PI * 52;

let lengths = { focus: 25 * 60000, break: 5 * 60000 };
let autoStart = false;
let mode = 'focus';
let left = lengths.focus;
let endAt = 0; // when running, the moment the phase ends
let done = 0;
let timer;

function minutes(value, fallback, max) {
  const n = Number(value);
  return (Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback) * 60000;
}

function clock(ms) {
  const s = Math.max(Math.ceil(ms / 1000), 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function draw() {
  const ms = endAt ? endAt - Date.now() : left;
  const share = 1 - Math.max(ms, 0) / lengths[mode];
  ring.style.strokeDasharray = `${C * share} ${C}`;
  ring.style.opacity = share > 0 ? '1' : '0'; // a round cap would show a dot at zero
  time.textContent = clock(ms);
  time.parentElement.setAttribute(
    'aria-label',
    `${mode === 'focus' ? 'Focus' : 'Break'}, ${clock(ms)} left`,
  );
  modeEl.textContent = mode === 'focus' ? 'Focus' : 'Break';
  /** @type {HTMLElement} */ (document.querySelector('.pane')).dataset.mode = mode;
  countEl.textContent = `${done} ${done === 1 ? 'session' : 'sessions'} done`;
  startBtn.textContent = endAt ? 'Pause' : left < lengths[mode] ? 'Resume' : 'Start';
}

function switchMode(next) {
  mode = next;
  left = lengths[mode];
  endAt = 0;
  if (autoStart) endAt = Date.now() + left;
}

function tick() {
  clearTimeout(timer);
  if (endAt && Date.now() >= endAt) {
    if (mode === 'focus') done += 1;
    status.textContent =
      mode === 'focus' ? 'Focus done. Time for a break.' : 'Break over. Back to it.';
    switchMode(mode === 'focus' ? 'break' : 'focus');
  }
  draw();
  if (endAt) timer = setTimeout(tick, 250);
}

startBtn.addEventListener('click', () => {
  if (endAt) {
    left = endAt - Date.now();
    endAt = 0;
  } else {
    endAt = Date.now() + left;
    status.textContent = '';
  }
  tick();
});
document.getElementById('reset').addEventListener('click', () => {
  left = lengths[mode];
  endAt = 0;
  tick();
});
document.getElementById('skip').addEventListener('click', () => {
  status.textContent = '';
  switchMode(mode === 'focus' ? 'break' : 'focus');
  tick();
});

function settings(props) {
  const before = lengths[mode];
  lengths = {
    focus: minutes(props.focusMinutes, 25, 180),
    break: minutes(props.breakMinutes, 5, 60),
  };
  autoStart = props.autoStart === true;
  // A paused timer that has not started takes the new length.
  if (!endAt && left === before) left = lengths[mode];
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  tick();
});
tick();
