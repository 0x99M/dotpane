// A breathing coach: guided patterns drawn with requestAnimationFrame, timed sessions, and a log
// of finished sessions in dash.storage with minutes per day, the last 14 days and a streak.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const PATTERNS = {
  'Box 4-4-4-4': [4, 4, 4, 4],
  'Relax 4-7-8': [4, 7, 8, 0],
  'Coherent 5.5-5.5': [5.5, 0, 5.5, 0],
  'Calm 4-6': [4, 0, 6, 0],
  'Triangle 4-4-4': [4, 4, 4, 0],
  Custom: null,
};
const NAMES = ['Breathe in', 'Hold', 'Breathe out', 'Hold'];
const LENGTHS = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 0];
const DAY = 86400000;
const stored = await dash.storage.get('sessions').catch(() => undefined);
let sessions = Array.isArray(stored)
  ? stored
      .filter((s) => Number.isFinite(s?.at) && Number.isFinite(s.s) && typeof s.p === 'string')
      .slice(0, 400)
  : [];
let running = false;
let start = 0;
let frame = 0;
let timings = PATTERNS['Box 4-4-4-4'];

function currentTimings() {
  const p = $('pattern').value;
  if (PATTERNS[p]) return PATTERNS[p];
  const read = (id, min) => {
    const v = Number($(id).value);
    return Number.isFinite(v) ? Math.min(Math.max(v, min), 15) : min;
  };
  return [read('c-in', 1), read('c-hold', 0), read('c-out', 1), read('c-rest', 0)];
}

const sessionSeconds = () => Number($('length').value) * 60;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Where in the cycle we are: { phase (0-3), t (0..1 through it), left (seconds) }.
function locate(elapsed) {
  const cycle = timings.reduce((a, b) => a + b, 0);
  let at = elapsed % cycle;
  for (let i = 0; i < 4; i += 1) {
    if (timings[i] === 0) continue;
    if (at < timings[i]) return { phase: i, t: at / timings[i], left: timings[i] - at };
    at -= timings[i];
  }
  return { phase: 0, t: 0, left: timings[0] };
}

function render(now) {
  const elapsed = (now - start) / 1000;
  const total = sessionSeconds();
  if (total > 0 && elapsed >= total) return finish(elapsed, 'Session done. Well breathed.');
  const { phase, t, left } = locate(elapsed);
  const eased = 0.5 - Math.cos(Math.PI * t) / 2;
  const r = phase === 0 ? 16 + 24 * eased : phase === 1 ? 40 : phase === 2 ? 40 - 24 * eased : 16;
  $('lung').setAttribute('r', String(r));
  $('phase-ring').style.strokeDashoffset = String(100 - t * 100);
  $('phase-ring').setAttribute('class', `phase-ring p${phase}`);
  $('session').style.strokeDashoffset = String(total > 0 ? 100 - (elapsed / total) * 100 : 100);
  $('count').textContent = String(Math.ceil(left));
  if ($('phase').textContent !== NAMES[phase]) $('phase').textContent = NAMES[phase];
  $('clock').textContent = total > 0 ? `${mmss(total - elapsed)} left` : mmss(elapsed);
  frame = requestAnimationFrame(render);
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('sessions', sessions).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 500);
}

function reset(message) {
  running = false;
  cancelAnimationFrame(frame);
  $('toggle').textContent = 'Start';
  $('phase').textContent = message;
  $('count').textContent = '';
  $('lung').setAttribute('r', '16');
  $('phase-ring').style.strokeDashoffset = '100';
  $('session').style.strokeDashoffset = '100';
  const total = sessionSeconds();
  $('clock').textContent = total > 0 ? `${mmss(total)} session` : 'No time limit';
}

function finish(elapsed, message) {
  reset(message);
  if (elapsed >= 30) {
    sessions = [
      { at: Date.now(), p: $('pattern').value, s: Math.round(elapsed) },
      ...sessions,
    ].slice(0, 400);
    save();
    drawLog();
  }
}

const dayStart = (ms) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

function drawLog() {
  const today = dayStart(Date.now());
  const perDay = new Map();
  for (const s of sessions) {
    const d = dayStart(s.at);
    perDay.set(d, (perDay.get(d) ?? 0) + s.s / 60);
  }
  const minutes = (d) => perDay.get(d) ?? 0;
  $('today').textContent = String(Math.round(minutes(today)));
  let week = 0;
  for (let i = 0; i < 7; i += 1) week += minutes(dayStart(today - i * DAY + DAY / 2));
  $('week').textContent = String(Math.round(week));
  // A streak counts back from today, or from yesterday if today has no session yet.
  let streak = 0;
  let d = perDay.has(today) ? today : dayStart(today - DAY / 2);
  while (perDay.has(d)) {
    streak += 1;
    d = dayStart(d - DAY / 2);
  }
  $('streak').textContent = String(streak);

  const days = Array.from({ length: 14 }, (_, i) => dayStart(today - (13 - i) * DAY + DAY / 2));
  const top = Math.max(5, ...days.map(minutes));
  const NS = 'http://www.w3.org/2000/svg';
  $('chart').replaceChildren(
    ...days.map((day, i) => {
      const rect = document.createElementNS(NS, 'rect');
      const h = Math.max((minutes(day) / top) * 66, minutes(day) > 0 ? 3 : 1);
      rect.setAttribute('x', String(i * 20 + 3));
      rect.setAttribute('width', '14');
      rect.setAttribute('y', String(70 - h));
      rect.setAttribute('height', String(h));
      rect.setAttribute('class', day === today ? 'today' : minutes(day) > 0 ? 'some' : 'none');
      const title = document.createElementNS(NS, 'title');
      title.textContent = `${new Date(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: ${Math.round(minutes(day))} min`;
      rect.append(title);
      return rect;
    }),
  );
  $('chart').setAttribute(
    'aria-label',
    `Minutes of breathing on each of the last 14 days, ${Math.round(days.reduce((a, day) => a + minutes(day), 0))} in all`,
  );
  $('sessions').replaceChildren(
    ...sessions.slice(0, 30).map((s) => {
      const li = document.createElement('li');
      const what = document.createElement('span');
      what.textContent = s.p;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = `${mmss(s.s)} · ${new Date(s.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
      li.append(what, when);
      return li;
    }),
  );
  $('no-sessions').hidden = sessions.length > 0;
}

function options(select, items) {
  select.replaceChildren(
    ...items.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }),
  );
}

options(
  $('pattern'),
  Object.keys(PATTERNS).map((k) => [k, k]),
);
options(
  $('length'),
  LENGTHS.map((m) => [String(m), m === 0 ? 'No limit' : `${m} min`]),
);
function settingsChanged() {
  $('custom').hidden = $('pattern').value !== 'Custom';
  timings = currentTimings();
  if (!running) reset('Ready when you are');
}
$('pattern').addEventListener('change', settingsChanged);
$('length').addEventListener('change', settingsChanged);
$('custom').addEventListener('input', settingsChanged);
$('toggle').addEventListener('click', () => {
  if (running) return finish((performance.now() - start) / 1000, 'Stopped. Every breath counts.');
  timings = currentTimings();
  running = true;
  start = performance.now();
  $('toggle').textContent = 'Stop';
  frame = requestAnimationFrame(render);
});
function applyProps(props) {
  $('pattern').value = Object.hasOwn(PATTERNS, props.pattern) ? props.pattern : 'Box 4-4-4-4';
  const m = Number(props.minutes);
  const nearest = LENGTHS.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a), 3);
  $('length').value = String(Number.isFinite(m) ? nearest : 3);
  settingsChanged();
}
dash.onProps(applyProps);
applyProps(dash.props);
drawLog();
