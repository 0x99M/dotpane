// Stretch routines: three built in plus your own (kept in dash.storage), each a guided countdown
// with a progress ring, a cue to switch sides and optional sounds. Finished routines are logged
// for a streak and a four-week calendar. No network; timing uses setTimeout against Date.now().
const SVG = 'http://www.w3.org/2000/svg';
const HOW = new Map([
  ['neck tilt', 'Lower one ear towards the shoulder, slowly.'],
  ['shoulder rolls', 'Roll both shoulders up, back and down in slow circles.'],
  ['chest opener', 'Clasp your hands behind your back and lift the chest a little.'],
  ['seated twist', 'Sit tall and turn from the waist, a hand on the chair back.'],
  ['side reach', 'Reach one arm overhead and lean the other way.'],
  ['wrist stretch', 'Arm out, palm up; ease the fingers back with the other hand.'],
  ['arm circles', 'Arms out to the sides; draw small circles, then larger ones.'],
  ['forward fold', 'Stand with soft knees and let the head and arms hang down.'],
  ['calf stretch', 'Hands on a wall, one leg back with the heel down.'],
  ['hip circles', 'Hands on hips, feet apart; circle the hips slowly both ways.'],
  ['reach up tall', 'Stand tall and reach both arms up, fingers spread.'],
  ["child's pose", 'Kneel, sit back on your heels and walk the hands forward.'],
  ['cat and cow', 'On hands and knees, round the back up, then let it dip, slowly.'],
  ['figure-four stretch', 'Lying down, cross one ankle over the other knee and draw it in.'],
  ['lying twist', 'Lying down, let both knees fall to one side, arms out wide.'],
  ['knees to chest', 'Lying down, hug both knees in and rock gently.'],
  ['slow breathing', 'Lie still and breathe in for four counts, out for six.'],
]);
const BUILT_IN = [
  {
    name: 'Desk break',
    lines: [
      'Neck tilt 20 each side',
      'Shoulder rolls 30',
      'Chest opener 30',
      'Seated twist 20 each side',
      'Side reach 20 each side',
      'Wrist stretch 15 each side',
    ],
  },
  {
    name: 'Morning loosen-up',
    lines: [
      'Arm circles 30',
      'Side reach 20 each side',
      'Forward fold 40',
      'Calf stretch 25 each side',
      'Hip circles 30',
      'Reach up tall 20',
    ],
  },
  {
    name: 'Evening wind-down',
    lines: [
      "Child's pose 60",
      'Cat and cow 45',
      'Figure-four stretch 30 each side',
      'Lying twist 30 each side',
      'Knees to chest 45',
      'Slow breathing 60',
    ],
  },
];
const LINE = /^(.*?)(?:\s+(\d{1,3})\s*(?:s|sec|secs|seconds)?)?(\s+each\s+side)?$/iu;
const KEEP_LOG = 300;
const $ = (id) => document.getElementById(id);
const btn = (id) => /** @type {HTMLButtonElement} */ ($(id));
const pick = /** @type {HTMLSelectElement} */ ($('pick'));
const ename = /** @type {HTMLInputElement} */ ($('ename'));
const elines = /** @type {HTMLTextAreaElement} */ ($('elines'));
const arc = $('arc');
const CIRC = 2 * Math.PI * 52;
arc.setAttribute('stroke-dasharray', String(CIRC));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};

function parseLines(lines) {
  const out = [];
  for (const raw of lines) {
    const m = LINE.exec(String(raw).trim().slice(0, 80));
    const name = (m?.[1] ?? '').trim();
    if (name === '') continue;
    const secs = Math.min(Math.max(Number(m[2] ?? 30) || 30, 5), 600);
    out.push({ name, secs, sides: Boolean(m[3]), how: HOW.get(name.toLowerCase()) ?? '' });
  }
  return out.slice(0, 30);
}

// A step done on each side becomes two segments, left then right.
function segmentsOf(steps) {
  return steps.flatMap((s, step) =>
    s.sides
      ? [
          { ...s, step, side: 'Left side' },
          { ...s, step, side: 'Right side' },
        ]
      : [{ ...s, step, side: '' }],
  );
}

function cleanCustoms(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r) => r && typeof r.name === 'string' && Array.isArray(r.lines))
    .map((r) => ({ name: r.name.slice(0, 40), lines: r.lines.map(String).slice(0, 30) }))
    .slice(0, 12);
}

function cleanLog(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e) => e && typeof e.at === 'string' && Number.isFinite(Date.parse(e.at)))
    .map((e) => ({ at: e.at, r: String(e.r ?? '').slice(0, 40) }))
    .slice(-KEEP_LOG);
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

function store(key, value) {
  dash.storage.set(key, value).catch((err) => dash.log(`${key} not saved:`, err.code ?? err));
}

let customs = cleanCustoms(await read('routines'));
let log = cleanLog(await read('log'));
const savedSound = await read('sound');
let sound = typeof savedSound === 'boolean' ? savedSound : dash.props.sound !== false;
let chosen = String((await read('pick')) ?? BUILT_IN[0].name);

let steps = [];
let segs = [];
let index = 0;
let state = 'ready'; // ready | running | paused | done
let endAt = 0;
let left = 0;
let lastSecond = -1;
let timer;
let editing = null; // null, or { original: name or '' for a new routine }
let deleteArmed = 0;

const allRoutines = () => [
  ...BUILT_IN.map((r) => ({ ...r, builtIn: true })),
  ...customs.map((r) => ({ ...r, builtIn: false })),
];
const current = () => allRoutines().find((r) => r.name === chosen) ?? allRoutines()[0];

// Sounds use WebAudio, started from the first click as browsers require.
let audio;
function wake() {
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch (err) {
    dash.log('no sound:', String(err));
  }
}
function tone(freq, at, length) {
  if (!sound || !audio) return;
  const t = audio.currentTime + at;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length + 0.05);
}
const cue = (seg) =>
  seg.side === 'Right side' ? (tone(660, 0, 0.15), tone(660, 0.2, 0.15)) : tone(880, 0, 0.25);

function load() {
  steps = parseLines(current().lines);
  segs = segmentsOf(steps);
  chosen = current().name;
  index = 0;
  state = 'ready';
  left = (segs[0]?.secs ?? 0) * 1000;
}

function finish() {
  log = [...log, { at: new Date().toISOString(), r: chosen }].slice(-KEEP_LOG);
  store('log', log);
  tone(523, 0, 0.2);
  tone(659, 0.2, 0.2);
  tone(784, 0.4, 0.4);
  renderStats();
}

const msLeft = () => (state === 'running' ? Math.max(0, endAt - Date.now()) : left);

// Segments that ended while the pane was hidden are caught up on in one go.
function advance() {
  let moved = false;
  while (state === 'running' && Date.now() >= endAt) {
    if (index + 1 >= segs.length) {
      state = 'done';
      left = 0;
      finish();
      return;
    }
    index += 1;
    endAt += segs[index].secs * 1000;
    moved = true;
  }
  if (moved) cue(segs[index]);
}

function loop() {
  clearTimeout(timer);
  advance();
  if (state === 'running') {
    const s = Math.ceil(msLeft() / 1000);
    if (s !== lastSecond && s >= 1 && s <= 3) tone(440, 0, 0.08);
    lastSecond = s;
  }
  renderPlayer();
  if (state === 'running') timer = setTimeout(loop, 200);
}

function goTo(i) {
  index = i;
  left = segs[i].secs * 1000;
  if (state === 'running') endAt = Date.now() + left;
  else if (state === 'done') state = 'paused';
  loop();
}

const LABEL = { ready: 'Start', running: 'Pause', paused: 'Resume', done: 'Again' };

function renderPlayer() {
  const empty = segs.length === 0;
  const seg = segs[index];
  const done = state === 'done';
  const ms = msLeft();
  const total = segs.reduce((sum, s) => sum + s.secs * 1000, 0);
  const before = segs.slice(0, index).reduce((sum, s) => sum + s.secs * 1000, 0);
  const elapsed = done ? total : before + (seg ? seg.secs * 1000 - ms : 0);
  const frac = done || !seg ? 1 : 1 - ms / (seg.secs * 1000);
  arc.setAttribute('stroke-dashoffset', String(CIRC * (1 - frac)));
  $('ringTime').textContent = clock(ms);
  $('ringSide').textContent = done ? 'done' : (seg?.side ?? '');
  $('ring').setAttribute(
    'aria-label',
    done ? 'Routine done' : `${clock(ms)} left of ${seg ? seg.name : 'this step'}`,
  );
  $('name').textContent = empty ? 'No steps' : done ? 'Routine done' : seg.name;
  $('how').textContent = empty
    ? 'Edit this routine to add steps.'
    : done
      ? `${steps.length} stretches in ${clock(total)}. Logged for today.`
      : `${seg.how}${segs[index + 1] ? ` Next: ${segs[index + 1].name}${segs[index + 1].side ? `, ${segs[index + 1].side.toLowerCase()}` : ''}.` : ' Last step.'}`.trim();
  // The cue to switch shows for the first four seconds of a right side.
  $('switch').hidden = !(
    state === 'running' &&
    seg?.side === 'Right side' &&
    seg.secs * 1000 - ms < 4000
  );
  const share = total > 0 ? Math.round((elapsed / total) * 100) : 0;
  $('fill').style.width = `${share}%`;
  $('bar').setAttribute('aria-valuenow', String(share));
  $('routineTime').textContent = `${clock(elapsed)} of ${clock(total)}`;
  btn('play').textContent = LABEL[state];
  btn('play').disabled = empty;
  btn('back').disabled = empty || (!done && index === 0 && ms >= (seg?.secs ?? 0) * 1000);
  btn('skip').disabled = empty || done;
  for (const li of $('list').children) {
    const i = Number(/** @type {HTMLElement} */ (li).dataset.step);
    li.className = done || i < (seg?.step ?? 0) ? 'past' : i === seg?.step ? 'now' : '';
  }
}

function renderList() {
  $('list').replaceChildren(
    ...steps.map((s, i) => {
      const li = document.createElement('li');
      li.dataset.step = String(i);
      const name = document.createElement('span');
      name.textContent = s.name;
      const time = document.createElement('span');
      time.textContent = s.sides ? `${s.secs} s each side` : `${s.secs} s`;
      li.append(name, time);
      return li;
    }),
  );
}

function renderPicker() {
  const options = allRoutines().map((r) => {
    const o = document.createElement('option');
    o.value = r.name;
    o.textContent = r.builtIn ? r.name : `${r.name} (mine)`;
    return o;
  });
  pick.replaceChildren(...options);
  pick.value = chosen;
  btn('edit').textContent = current().builtIn ? 'Copy' : 'Edit';
  btn('sound').setAttribute('aria-pressed', String(sound));
}

function stat(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  return div;
}

function renderStats() {
  const days = new Set(log.map((e) => dayKey(new Date(e.at))));
  const today = addDays(new Date(), 0);
  let d = days.has(dayKey(today)) ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(dayKey(d))) {
    streak += 1;
    d = addDays(d, -1);
  }
  const monday = dayKey(mondayOf(today));
  const week = log.filter((e) => dayKey(new Date(e.at)) >= monday).length;
  $('stats').replaceChildren(
    stat('Streak', `${streak} day${streak === 1 ? '' : 's'}`),
    stat('This week', String(week)),
    stat('All time', String(log.length)),
  );

  // Four rows of weeks, Monday first, ending with this week.
  const svg = $('cal');
  const cell = 14;
  const top = 10;
  const start = addDays(mondayOf(today), -21);
  svg.setAttribute('viewBox', `0 0 ${7 * cell} ${top + 4 * cell}`);
  const nodes = [];
  const letter = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });
  let count = 0;
  for (let i = 0; i < 7; i += 1) {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * cell + (cell - 2) / 2));
    t.setAttribute('y', '7');
    t.textContent = letter.format(addDays(start, i));
    nodes.push(t);
  }
  for (let i = 0; i < 28; i += 1) {
    const day = addDays(start, i);
    if (day > today) break;
    const key = dayKey(day);
    const hit = days.has(key);
    if (hit) count += 1;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String((i % 7) * cell));
    r.setAttribute('y', String(top + Math.floor(i / 7) * cell));
    r.setAttribute('width', String(cell - 2));
    r.setAttribute('height', String(cell - 2));
    r.setAttribute('rx', '3');
    r.setAttribute('class', `${hit ? 'd1' : 'd0'}${key === dayKey(today) ? ' today' : ''}`);
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${fmtDay.format(day)}: ${hit ? 'routine done' : 'none'}`;
    r.append(title);
    nodes.push(r);
  }
  svg.replaceChildren(...nodes);
  svg.setAttribute('aria-label', `Last four weeks: ${count} days with a finished routine`);
}

function render() {
  renderPicker();
  renderList();
  renderStats();
  loop();
}

function openEditor() {
  const r = current();
  editing = { original: r.builtIn ? '' : r.name };
  ename.value = r.builtIn ? `${r.name} (mine)`.slice(0, 40) : r.name;
  elines.value = r.lines.join('\n');
  showEditor(true);
}

function showEditor(on) {
  if (!on) editing = null;
  $('editor').hidden = !on;
  $('side').hidden = on;
  $('eerr').textContent = '';
  deleteArmed = 0;
  btn('edelete').textContent = 'Delete';
  btn('edelete').hidden = !on || editing?.original === '';
  if (on) ename.focus();
}

function saveEditor() {
  const name = ename.value.trim().slice(0, 40);
  const lines = elines.value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const say = (text) => ($('eerr').textContent = text);
  if (name === '') return say('Give the routine a name.');
  if (BUILT_IN.some((r) => r.name.toLowerCase() === name.toLowerCase()))
    return say('That name belongs to a built-in routine.');
  const clash = customs.find(
    (r) => r.name.toLowerCase() === name.toLowerCase() && r.name !== editing?.original,
  );
  if (clash) return say('You already have a routine with that name.');
  const parsed = parseLines(lines);
  if (parsed.length === 0) return say('Add at least one step, such as Neck tilt 30.');
  const kept = parsed.map((s) => `${s.name} ${s.secs}${s.sides ? ' each side' : ''}`);
  const others = customs.filter((r) => r.name !== editing?.original);
  if (!editing?.original && others.length >= 12) return say('You can keep up to 12 routines.');
  customs = [...others, { name, lines: kept }];
  store('routines', customs);
  chosen = name;
  store('pick', chosen);
  showEditor(false);
  load();
  render();
}

// Delete asks twice, since the sandbox has no confirm().
function deleteRoutine() {
  if (Date.now() - deleteArmed > 4000) {
    deleteArmed = Date.now();
    btn('edelete').textContent = 'Click again';
    return;
  }
  customs = customs.filter((r) => r.name !== editing?.original);
  store('routines', customs);
  chosen = BUILT_IN[0].name;
  store('pick', chosen);
  showEditor(false);
  load();
  render();
}

pick.addEventListener('change', () => {
  chosen = pick.value;
  store('pick', chosen);
  clearTimeout(timer);
  load();
  render();
});
btn('sound').addEventListener('click', () => {
  sound = !sound;
  store('sound', sound);
  wake();
  renderPicker();
});
btn('edit').addEventListener('click', openEditor);
btn('new').addEventListener('click', () => {
  editing = { original: '' };
  ename.value = '';
  elines.value = 'Neck tilt 20 each side\nShoulder rolls 30';
  showEditor(true);
});
btn('esave').addEventListener('click', saveEditor);
btn('ecancel').addEventListener('click', () => showEditor(false));
btn('edelete').addEventListener('click', deleteRoutine);
ename.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveEditor();
});

btn('play').addEventListener('click', () => {
  if (segs.length === 0) return;
  wake();
  if (state === 'running') {
    left = msLeft();
    state = 'paused';
  } else {
    if (state === 'done') {
      index = 0;
      left = segs[0].secs * 1000;
    }
    if (state !== 'paused') cue(segs[index]);
    endAt = Date.now() + left;
    state = 'running';
  }
  loop();
});
// Back restarts the step after its first three seconds, and goes to the one before otherwise.
btn('back').addEventListener('click', () => {
  if (segs.length === 0) return;
  if (state === 'done') return goTo(segs.length - 1);
  const into = segs[index].secs * 1000 - msLeft();
  goTo(into > 3000 || index === 0 ? index : index - 1);
});
btn('skip').addEventListener('click', () => {
  if (segs.length === 0 || state === 'done') return;
  if (index + 1 < segs.length) {
    goTo(index + 1);
    if (state === 'running') cue(segs[index]);
    return;
  }
  state = 'done';
  left = 0;
  finish();
  loop();
});

function atMidnight() {
  const now = new Date();
  setTimeout(
    () => {
      renderStats();
      atMidnight();
    },
    addDays(now, 1).getTime() - now.getTime() + 1000,
  );
}

dash.onProps((props) => {
  sound = props.sound !== false;
  store('sound', sound);
  renderPicker();
});
load();
render();
atMidnight();
