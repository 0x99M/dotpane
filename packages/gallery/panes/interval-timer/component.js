// Interval timer: a 5-second get-ready, then rounds of work and rest counted down against the
// clock with a local timer (dash.refresh is far too slow), with beeps at each change.
const READY = 5;
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const startBtn = $('start');
const pad = (n) => String(n).padStart(2, '0');

/** @type {{ kind: string, label: string, secs: number, round: number }[]} */
let phases = [];
let rounds = 1;
let index = -1;
let running = false;
let endsAt = 0;
let left = 0;
let lastBeep = -1;
let timer;
/** @type {AudioContext | undefined} */
let audio;

function num(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
}

function build(props) {
  const work = num(props.work, 40, 5, 3600);
  const rest = num(props.rest, 20, 0, 3600);
  rounds = num(props.rounds, 8, 1, 50);
  phases = [{ kind: 'ready', label: 'Get ready', secs: READY, round: 1 }];
  for (let r = 1; r <= rounds; r += 1) {
    phases.push({ kind: 'work', label: 'Work', secs: work, round: r });
    if (rest > 0 && r < rounds) phases.push({ kind: 'rest', label: 'Rest', secs: rest, round: r });
  }
}

const clock = (secs) => `${Math.floor(secs / 60)}:${pad(secs % 60)}`;
const totalSecs = (from) => phases.slice(from).reduce((a, p) => a + p.secs, 0);

function beep(freq, length) {
  if (dash.props.sound === false || !audio) return;
  try {
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + length + 0.02);
  } catch (err) {
    dash.log('no sound:', String(err));
  }
}

function render(remainingMs) {
  const done = index >= phases.length;
  const phase = index >= 0 && !done ? phases[index] : null;
  pane.dataset.kind = done ? 'done' : (phase?.kind ?? 'ready');
  $('phase').textContent = done ? 'Done' : phase ? phase.label : 'Ready';
  const secs = phase
    ? Math.max(0, Math.ceil(remainingMs / 1000))
    : done
      ? 0
      : (phases[1]?.secs ?? 0);
  $('time').textContent = clock(secs);
  const round = done ? rounds : (phase?.round ?? 1);
  $('round').textContent = `Round ${round} of ${rounds}`;
  const fill = phase ? 1 - remainingMs / (phase.secs * 1000) : done ? 1 : 0;
  $('fill').style.width = `${Math.round(Math.min(Math.max(fill, 0), 1) * 100)}%`;
  $('rounds').replaceChildren(
    ...Array.from({ length: rounds }, (_, i) => {
      const li = document.createElement('li');
      const r = i + 1;
      const past = done || r < round || (r === round && phase?.kind === 'rest');
      li.className = past ? 'done' : r === round && phase?.kind === 'work' ? 'now' : '';
      li.setAttribute('aria-label', `Round ${r}${past ? ', done' : ''}`);
      return li;
    }),
  );
  startBtn.textContent = running ? 'Pause' : index >= 0 && !done ? 'Resume' : 'Start';
  if (done) $('total').textContent = `Finished ${rounds} rounds in ${clock(totalSecs(1))}.`;
  else if (phase)
    $('total').textContent = `${clock(Math.ceil(remainingMs / 1000) + totalSecs(index + 1))} left`;
  else $('total').textContent = `Total ${clock(totalSecs(1))}`;
}

function enter(i) {
  index = i;
  if (index >= phases.length) {
    running = false;
    beep(660, 0.6);
    render(0);
    return;
  }
  beep(phases[index].kind === 'work' ? 880 : 520, 0.35);
}

function tick() {
  clearTimeout(timer);
  if (!running) return;
  let remaining = endsAt - Date.now();
  // A hidden tab may wake late: step over every interval that already ended.
  while (remaining <= 0 && running) {
    enter(index + 1);
    if (!running) return;
    endsAt += phases[index].secs * 1000;
    remaining = endsAt - Date.now();
    lastBeep = -1;
  }
  const secs = Math.ceil(remaining / 1000);
  if (secs <= 3 && secs !== lastBeep) {
    lastBeep = secs;
    beep(440, 0.12);
  }
  render(remaining);
  timer = setTimeout(tick, Math.min(250, (remaining % 1000) + 5));
}

function reset() {
  running = false;
  clearTimeout(timer);
  index = -1;
  left = 0;
  render(0);
}

startBtn.addEventListener('click', () => {
  try {
    audio ??= new AudioContext();
  } catch {
    audio = undefined;
  }
  if (running) {
    running = false;
    left = endsAt - Date.now();
    clearTimeout(timer);
    render(left);
    return;
  }
  if (index < 0 || index >= phases.length) {
    index = 0;
    left = phases[0].secs * 1000;
    lastBeep = -1;
  }
  running = true;
  endsAt = Date.now() + left;
  tick();
});

$('skip').addEventListener('click', () => {
  if (index < 0 || index >= phases.length) return;
  enter(index + 1);
  if (index >= phases.length) return;
  left = phases[index].secs * 1000;
  endsAt = Date.now() + left;
  lastBeep = -1;
  if (running) tick();
  else render(left);
});

$('reset').addEventListener('click', reset);

build(dash.props);
reset();
dash.onProps((props) => {
  build(props);
  reset();
});
