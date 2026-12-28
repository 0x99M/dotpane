// A fasting timer with a log in dash.storage: start now or earlier, move the start while
// fasting, and see the last 14 fasts against the goal, the average, goals met and the streak.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP = 90;
const CIRCUMFERENCE = 2 * Math.PI * 52;
const $ = (id) => document.getElementById(id);
const arc = $('arc');
const toggle = /** @type {HTMLButtonElement} */ ($('toggle'));
const startAt = /** @type {HTMLInputElement} */ ($('startAt'));
const goalInput = /** @type {HTMLInputElement} */ ($('goal'));
const fmtWhen = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const fmtHour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** @typedef {{ start: number, end: number, goal: number }} Fast */

const clampGoal = (n) => (Number.isFinite(n) && n >= 1 && n <= 72 ? Math.round(n * 2) / 2 : null);
let goal = clampGoal(Number(dash.props.hours)) ?? 16;
/** @type {number | null} */
let start = null;
/** @type {Fast[]} */
let fasts = [];
let timer;
let note = '';

// Times are kept as ISO strings; anything else, or a time in the future, is ignored.
function timeOf(v) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t <= Date.now() + 60000 ? t : null;
}
const iso = (t) => new Date(t).toISOString();
const pad = (n) => String(n).padStart(2, '0');
const localInput = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function clock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

function short(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  return `${Math.floor(mins / 60)} h ${pad(mins % 60)} min`;
}

const hoursOf = (f) => (f.end - f.start) / 3600000;
const met = (f) => hoursOf(f) >= f.goal;

function save() {
  dash.storage
    .set('state', {
      goal,
      start: start === null ? null : iso(start),
      fasts: fasts
        .slice(-KEEP)
        .map((f) => ({ start: iso(f.start), end: iso(f.end), goal: f.goal })),
    })
    .catch((err) => dash.log('not saved:', err?.code ?? err));
}

function draw() {
  const target = goal * 3600000;
  arc.setAttribute('stroke-dasharray', String(CIRCUMFERENCE));
  let share = 0;
  if (start === null) {
    $('elapsed').textContent = '0:00:00';
    $('state').textContent = 'Not fasting';
    $('ends').textContent = note || `Goal ${goal} h`;
    toggle.textContent = 'Start fast';
    toggle.classList.remove('stop');
    $('ring').setAttribute('aria-label', 'Not fasting at the moment');
  } else {
    const elapsed = Math.max(0, Date.now() - start);
    share = Math.min(elapsed / target, 1);
    $('elapsed').textContent = clock(elapsed);
    $('state').textContent =
      share >= 1
        ? `Goal reached, ${short(elapsed - target)} over`
        : `${short(target - elapsed)} left`;
    $('ends').textContent = note || `Goal at ${fmtWhen.format(new Date(start + target))}`;
    toggle.textContent = 'End fast';
    toggle.classList.add('stop');
    $('ring').setAttribute(
      'aria-label',
      `Fasting for ${short(elapsed)} of a ${goal} hour goal, ${Math.floor(share * 100)}% done`,
    );
  }
  arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - share)));
  arc.classList.toggle('done', share >= 1);
}

function tick() {
  draw();
  clearTimeout(timer);
  timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

function svg(name, attrs, text) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderChart() {
  const chart = $('chart');
  const recent = fasts.slice(-14);
  const slot = 22;
  const left = 24;
  const top = 6;
  const height = 80;
  const width = left + 14 * slot;
  chart.setAttribute('viewBox', `0 0 ${width} ${top + height + 14}`);
  const most = Math.max(goal, ...recent.map(hoursOf)) * 1.1;
  const y = (h) => top + height - (h / most) * height;
  const nodes = [
    svg('line', { x1: left, x2: width, y1: top + height, y2: top + height, stroke: '#d5d9df' }),
  ];
  recent.forEach((f, i) => {
    const h = hoursOf(f);
    const x = left + i * slot + 3;
    const bar = svg('rect', {
      x,
      y: y(h),
      width: slot - 6,
      height: Math.max(1, top + height - y(h)),
      rx: 2,
      class: met(f) ? 'bar met' : 'bar',
    });
    bar.append(svg('title', {}, `${fmtWhen.format(new Date(f.start))}: ${short(f.end - f.start)}`));
    nodes.push(bar);
    nodes.push(
      svg(
        'text',
        { x: x + (slot - 6) / 2, y: top + height + 11, 'text-anchor': 'middle' },
        String(new Date(f.end).getDate()),
      ),
    );
  });
  nodes.push(svg('line', { x1: left, x2: width, y1: y(goal), y2: y(goal), class: 'goal-line' }));
  nodes.push(svg('text', { x: 0, y: y(goal) + 3 }, `${goal}h`));
  chart.replaceChildren(...nodes);
  const hit = recent.filter(met).length;
  chart.setAttribute(
    'aria-label',
    recent.length
      ? `Last ${recent.length} fasts: ${hit} reached their goal; the goal line is at ${goal} hours`
      : 'No finished fasts yet',
  );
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
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7),
  );
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const since = (t) => fasts.filter((f) => f.end >= t.getTime());
  const count = (list) => `${list.filter(met).length} of ${list.length}`;
  const recent = fasts.slice(-14);
  const avg = recent.length ? recent.reduce((a, f) => a + (f.end - f.start), 0) / recent.length : 0;
  let streak = 0;
  for (let i = fasts.length - 1; i >= 0 && met(fasts[i]); i -= 1) streak += 1;
  $('stats').replaceChildren(
    stat('Average', recent.length ? short(avg) : '–'),
    stat('Met this week', count(since(monday))),
    stat('Met this month', count(since(monthStart))),
    stat('Streak', `${streak} ${streak === 1 ? 'fast' : 'fasts'}`),
  );
}

function renderList() {
  $('empty').hidden = fasts.length > 0;
  $('list').replaceChildren(
    ...fasts
      .slice()
      .reverse()
      .map((f) => {
        const li = document.createElement('li');
        const when = document.createElement('span');
        when.textContent = `${fmtWhen.format(new Date(f.start))} → ${fmtHour.format(new Date(f.end))}`;
        const took = document.createElement('span');
        took.textContent = short(f.end - f.start);
        if (met(f)) took.className = 'met';
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = 'Remove';
        del.setAttribute(
          'aria-label',
          `Remove the fast that started ${fmtWhen.format(new Date(f.start))}`,
        );
        // Two clicks: the first asks, the second removes.
        del.addEventListener('click', () => {
          if (del.dataset.sure !== 'yes') {
            del.dataset.sure = 'yes';
            del.textContent = 'Sure?';
            return;
          }
          fasts = fasts.filter((x) => x !== f);
          save();
          renderLog();
          ($('list').querySelector('button') ?? toggle).focus();
        });
        li.append(when, took, del);
        return li;
      }),
  );
}

function renderLog() {
  goalInput.value = String(goal);
  renderChart();
  renderStats();
  renderList();
}

function say(text) {
  note = text;
  draw();
  if (text)
    setTimeout(() => {
      if (note === text) {
        note = '';
        draw();
      }
    }, 4000);
}

toggle.addEventListener('click', () => {
  if (start === null) {
    start = Date.now();
  } else {
    const end = Date.now();
    if (end - start >= 60000) fasts = [...fasts, { start, end, goal }].slice(-KEEP);
    else say('Under a minute, not logged.');
    start = null;
  }
  startAt.value = localInput(start ?? Date.now());
  save();
  renderLog();
  tick();
});

function setStart() {
  const t = new Date(startAt.value).getTime();
  const lastEnd = fasts.length ? fasts[fasts.length - 1].end : 0;
  if (!Number.isFinite(t)) return say('Pick a start date and time.');
  if (t > Date.now()) return say('The start cannot be in the future.');
  if (t < Date.now() - 7 * 86400000) return say('The start must be in the last 7 days.');
  if (t < lastEnd) return say('The start must be after your last fast ended.');
  start = t;
  save();
  say('');
  tick();
}

$('setStart').addEventListener('click', setStart);
startAt.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  setStart();
});

function applyGoal() {
  const g = clampGoal(Number(goalInput.value));
  if (g === null) {
    goalInput.value = String(goal);
    return;
  }
  goal = g;
  save();
  renderLog();
  draw();
}

goalInput.addEventListener('change', applyGoal);
goalInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  applyGoal();
});

try {
  const state = /** @type {any} */ (await dash.storage.get('state'));
  if (state && typeof state === 'object') {
    goal = clampGoal(Number(state.goal)) ?? goal;
    start = timeOf(state.start);
    fasts = (Array.isArray(state.fasts) ? state.fasts : [])
      .map((f) => ({
        start: timeOf(f?.start),
        end: timeOf(f?.end),
        goal: clampGoal(Number(f?.goal)) ?? goal,
      }))
      .filter((f) => f.start !== null && f.end !== null && f.end > f.start)
      .sort((a, b) => a.end - b.end)
      .slice(-KEEP);
  }
} catch (err) {
  dash.log('could not read storage:', err?.code ?? err);
}

dash.onProps((props) => {
  const g = clampGoal(Number(props.hours));
  if (g === null || g === goal) return;
  goal = g;
  save();
  renderLog();
  draw();
});

startAt.value = localInput(start ?? Date.now());
renderLog();
tick();
