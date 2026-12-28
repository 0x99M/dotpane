// Workout timer: saved interval workouts (warm-up, named moves, rest, rounds, cool-down) run
// against the clock with a local timer, beeps and a ring, plus a log of finished sessions.
// Workouts, the log and the sound setting are kept in dash.storage.
const SVG = 'http://www.w3.org/2000/svg';
const RING = 2 * Math.PI * 52;
const KEEP_LOG = 200;
const MAX_WORKOUTS = 12;
const $ = (id) => document.getElementById(id);
const input = (id) => /** @type {HTMLInputElement} */ ($(id));
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const editor = $('editor');
const moves = /** @type {HTMLTextAreaElement} */ ($('fMoves'));
const pad = (n) => String(n).padStart(2, '0');
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' });
const fmtLetter = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });

const BUILT_IN = [
  {
    name: 'Full body circuit',
    warm: 180,
    work: 40,
    rest: 20,
    rounds: 3,
    cool: 120,
    moves: ['Squats', 'Push-ups', 'Lunges', 'Plank', 'Jumping jacks'],
  },
  {
    name: 'Quick 20/10',
    warm: 60,
    work: 20,
    rest: 10,
    rounds: 4,
    cool: 60,
    moves: ['High knees', 'Mountain climbers'],
  },
  {
    name: 'Core ten',
    warm: 60,
    work: 45,
    rest: 15,
    rounds: 2,
    cool: 60,
    moves: ['Plank', 'Side plank, left', 'Side plank, right', 'Dead bug', 'Glute bridge'],
  },
];

/** @type {typeof BUILT_IN} */
let workouts = BUILT_IN;
/** @type {{ at: string, name: string, secs: number }[]} */
let log = [];
let chosen = 0;
let sound = true;
/** @type {{ kind: string, label: string, move: string, secs: number, where: string }[]} */
let phases = [];
let index = -1;
let running = false;
let endsAt = 0;
let left = 0;
let lastBeep = -1;
let timer;
let editing = -1;
/** @type {AudioContext | undefined} */
let audio;

function int(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
}

function cleanWorkout(w) {
  if (!w || typeof w !== 'object') return null;
  const name = String(w.name ?? '')
    .trim()
    .slice(0, 40);
  const list = Array.isArray(w.moves)
    ? w.moves
        .map((m) => String(m).trim().slice(0, 40))
        .filter((m) => m !== '')
        .slice(0, 20)
    : [];
  if (name === '') return null;
  return {
    name,
    warm: int(w.warm, 0, 0, 1800),
    work: int(w.work, 40, 5, 3600),
    rest: int(w.rest, 0, 0, 3600),
    rounds: int(w.rounds, 1, 1, 20),
    cool: int(w.cool, 0, 0, 1800),
    moves: list.length > 0 ? list : ['Work'],
  };
}

function build(w) {
  const out = [];
  if (w.warm > 0) out.push({ kind: 'ready', label: 'Warm-up', move: 'Warm up', secs: w.warm });
  for (let r = 1; r <= w.rounds; r += 1)
    w.moves.forEach((move, i) => {
      const where = `Round ${r} of ${w.rounds} · move ${i + 1} of ${w.moves.length}`;
      out.push({ kind: 'work', label: 'Work', move, secs: w.work, where });
      const last = r === w.rounds && i === w.moves.length - 1;
      if (w.rest > 0 && !last)
        out.push({ kind: 'rest', label: 'Rest', move: 'Rest', secs: w.rest, where });
    });
  if (w.cool > 0) out.push({ kind: 'ready', label: 'Cool-down', move: 'Cool down', secs: w.cool });
  return out.map((p) => ({ where: '', ...p }));
}

const clock = (secs) => {
  const s = Math.max(0, Math.round(secs));
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
    : `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
const sum = (list) => list.reduce((a, p) => a + p.secs, 0);
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function persist(key, value) {
  dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
}

function beep(freq, length) {
  if (!sound || !audio) return;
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

function renderWorkouts() {
  $('workouts').replaceChildren(
    ...workouts.map((w, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pick';
      b.setAttribute('aria-pressed', String(i === chosen));
      const name = document.createElement('span');
      name.textContent = w.name;
      const mins = document.createElement('small');
      mins.textContent = `${Math.round(sum(build(w)) / 60)} min`;
      b.append(name, mins);
      b.addEventListener('click', () => {
        if (running) return;
        chosen = i;
        persist('chosen', chosen);
        reset();
        renderWorkouts();
      });
      li.append(b);
      return li;
    }),
  );
}

function renderLog() {
  const now = new Date();
  const monday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - ((now.getDay() + 6) % 7),
  );
  const days = Array.from(
    { length: 7 },
    (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i),
  );
  const perDay = new Map();
  let count = 0;
  for (const e of log) {
    const key = e.at.slice(0, 10);
    if (key < dayKey(monday)) continue;
    perDay.set(key, (perDay.get(key) ?? 0) + e.secs);
    count += 1;
  }
  const total = [...perDay.values()].reduce((a, b) => a + b, 0);
  $('week').textContent = `${Math.round(total / 60)} min · ${count} done`;

  const svg = $('days');
  const w = 140;
  const h = 46;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const most = Math.max(60, ...perDay.values());
  const nodes = [];
  days.forEach((d, i) => {
    const secs = perDay.get(dayKey(d)) ?? 0;
    const bh = Math.max(2, (secs / most) * 32);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * 20 + 3));
    r.setAttribute('y', String(34 - bh));
    r.setAttribute('width', '14');
    r.setAttribute('height', String(bh));
    r.setAttribute('rx', '2');
    r.setAttribute('class', dayKey(d) === dayKey(now) ? 'today' : secs > 0 ? 'on' : '');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${fmtDay.format(d)}: ${Math.round(secs / 60)} min`;
    r.append(title);
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * 20 + 10));
    t.setAttribute('y', '44');
    t.textContent = fmtLetter.format(d);
    nodes.push(r, t);
  });
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `Minutes trained each day this week, ${Math.round(total / 60)} in all`,
  );

  const recent = log.slice(-20).reverse();
  $('log').replaceChildren(
    ...(recent.length > 0
      ? recent.map((e) => {
          const li = document.createElement('li');
          const [y, m, d] = e.at.slice(0, 10).split('-').map(Number);
          li.textContent = `${fmtDay.format(new Date(y, m - 1, d))} · ${e.name} · ${Math.round(e.secs / 60)} min`;
          return li;
        })
      : [
          Object.assign(document.createElement('li'), {
            textContent: 'Finished workouts show here.',
          }),
        ]),
  );
}

function render(remainingMs) {
  const workout = workouts[chosen];
  const done = index >= phases.length;
  const phase = index >= 0 && !done ? phases[index] : null;
  pane.dataset.kind = done ? 'done' : (phase?.kind ?? 'ready');
  $('phase').textContent = done ? 'Done' : phase ? phase.label : 'Ready';
  $('where').textContent = phase?.where || workout.name;
  const secs = phase ? Math.ceil(remainingMs / 1000) : done ? 0 : (phases[0]?.secs ?? 0);
  $('time').textContent = clock(secs);
  $('move').textContent = done ? 'Well done' : phase ? phase.move : (phases[0]?.move ?? '');
  const frac = phase ? remainingMs / (phase.secs * 1000) : done ? 0 : 1;
  $('ring').setAttribute(
    'stroke-dasharray',
    `${(Math.min(Math.max(frac, 0), 1) * RING).toFixed(1)} ${RING.toFixed(1)}`,
  );
  const nextPhase = phases[(phase ? index : -1) + 1];
  $('next').textContent = done
    ? 'Logged below.'
    : nextPhase
      ? `Next: ${nextPhase.move} (${clock(nextPhase.secs)})`
      : 'Last one';
  const total = sum(phases);
  const after = phase
    ? Math.ceil(remainingMs / 1000) + sum(phases.slice(index + 1))
    : done
      ? 0
      : total;
  $('fill').style.width = `${total > 0 ? Math.round(((total - after) / total) * 100) : 0}%`;
  $('left').textContent = done
    ? `Finished in ${clock(total)}`
    : `${clock(after)} of ${clock(total)} left`;
  $('start').textContent = running ? 'Pause' : phase ? 'Resume' : 'Start';
}

function finish() {
  running = false;
  beep(660, 0.6);
  const now = new Date();
  log = [
    ...log,
    {
      at: `${dayKey(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`,
      name: workouts[chosen].name,
      secs: sum(phases),
    },
  ].slice(-KEEP_LOG);
  persist('log', log);
  renderLog();
}

function enter(i) {
  index = i;
  if (index >= phases.length) {
    finish();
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
  phases = build(workouts[chosen]);
  index = -1;
  left = 0;
  render(0);
}

function openEditor(i) {
  if (running) return;
  editing = i;
  const w = workouts[i] ?? {
    name: 'My workout',
    warm: 60,
    work: 30,
    rest: 15,
    rounds: 3,
    cool: 60,
    moves: ['Squats', 'Push-ups'],
  };
  $('editTitle').textContent = i < 0 ? 'New workout' : 'Edit workout';
  input('fName').value = w.name;
  input('fWarm').value = String(w.warm);
  input('fCool').value = String(w.cool);
  input('fWork').value = String(w.work);
  input('fRest').value = String(w.rest);
  input('fRounds').value = String(w.rounds);
  moves.value = w.moves.join('\n');
  $('remove').hidden = i < 0 || workouts.length <= 1;
  $('remove').textContent = 'Delete';
  $('timerView').hidden = true;
  editor.hidden = false;
  input('fName').focus();
}

function closeEditor() {
  editor.hidden = true;
  $('timerView').hidden = false;
}

$('start').addEventListener('click', () => {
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
  if (phases.length === 0) return;
  if (index < 0 || index >= phases.length) {
    index = 0;
    left = phases[0].secs * 1000;
    lastBeep = -1;
    beep(phases[0].kind === 'work' ? 880 : 520, 0.35);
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
$('edit').addEventListener('click', () => openEditor(chosen));
$('add').addEventListener('click', () => {
  if (workouts.length < MAX_WORKOUTS) openEditor(-1);
});
$('cancel').addEventListener('click', closeEditor);
$('sound').addEventListener('click', () => {
  sound = !sound;
  $('sound').setAttribute('aria-pressed', String(sound));
  persist('sound', sound);
});

let armed;
$('remove').addEventListener('click', () => {
  if (!armed) {
    $('remove').textContent = 'Sure?';
    armed = setTimeout(() => {
      armed = undefined;
      $('remove').textContent = 'Delete';
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  workouts = workouts.filter((_, i) => i !== editing);
  chosen = 0;
  persist('workouts', workouts);
  persist('chosen', chosen);
  closeEditor();
  reset();
  renderWorkouts();
});

// The frame sandbox never fires a form's submit event, so Save is a plain button and Enter in
// a one-line field saves too.
function saveWorkout() {
  const w = cleanWorkout({
    name: input('fName').value,
    warm: input('fWarm').value,
    cool: input('fCool').value,
    work: input('fWork').value,
    rest: input('fRest').value,
    rounds: input('fRounds').value,
    moves: moves.value.split('\n'),
  });
  if (!w) {
    input('fName').focus();
    return;
  }
  if (editing < 0) {
    workouts = [...workouts, w].slice(0, MAX_WORKOUTS);
    chosen = workouts.length - 1;
  } else {
    workouts = workouts.map((old, i) => (i === editing ? w : old));
    chosen = editing;
  }
  persist('workouts', workouts);
  persist('chosen', chosen);
  closeEditor();
  reset();
  renderWorkouts();
}

$('saveWorkout').addEventListener('click', saveWorkout);
for (const field of editor.querySelectorAll('input'))
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    saveWorkout();
  });

try {
  const [savedWorkouts, savedLog, savedChosen, savedSound] = /** @type {any[]} */ (
    await Promise.all(['workouts', 'log', 'chosen', 'sound'].map((k) => dash.storage.get(k)))
  );
  if (Array.isArray(savedWorkouts)) {
    const list = savedWorkouts.map(cleanWorkout).filter(Boolean).slice(0, MAX_WORKOUTS);
    if (list.length > 0) workouts = list;
  }
  if (Array.isArray(savedLog))
    log = savedLog
      .filter((e) => e && /^\d{4}-\d{2}-\d{2}/u.test(String(e.at)) && Number.isFinite(e.secs))
      .map((e) => ({
        at: String(e.at).slice(0, 16),
        name: String(e.name ?? 'Workout').slice(0, 40),
        secs: Math.max(0, e.secs),
      }))
      .slice(-KEEP_LOG);
  chosen = int(savedChosen, 0, 0, workouts.length - 1);
  sound = savedSound !== false;
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
$('sound').setAttribute('aria-pressed', String(sound));
renderWorkouts();
renderLog();
reset();
