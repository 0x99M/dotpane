// Up to eight habits, daily or N times a week, kept in dash.storage: tick the last seven days,
// see each habit's rate and streaks, and a year heat map for one habit or for all of them.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 400;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const WEEKLY = /\s*(\d)\s*[x×]?\s*\/\s*w(?:ee)?k\s*$/iu;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "Gym 3/week" is a habit kept three times a week; anything else is daily.
function habitsFrom(props) {
  const raw = Array.isArray(props.habits) ? props.habits : [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const text = String(item).trim().slice(0, 60);
    const m = WEEKLY.exec(text);
    const name = (m ? text.slice(0, m.index) : text).trim();
    if (name === '' || seen.has(name)) continue;
    seen.add(name);
    const perWeek = m ? Math.min(Math.max(Number(m[1]), 1), 7) : 7;
    out.push({ name, perWeek });
  }
  return out.slice(0, 8);
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [name, days] of Object.entries(value))
    if (Array.isArray(days)) out[name] = days.filter((d) => typeof d === 'string' && DATE.test(d));
  return out;
}

let habits = habitsFrom(dash.props);
let ticks = {};
try {
  ticks = clean(await dash.storage.get('ticks'));
} catch (err) {
  dash.log('could not read ticks:', err.code ?? err);
}
let chosen = habits[0]?.name ?? '';
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS));
    ticks = Object.fromEntries(
      Object.entries(ticks)
        .map(([name, days]) => [name, days.filter((d) => d >= oldest)])
        .filter(([, days]) => days.length > 0),
    );
    dash.storage.set('ticks', ticks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Streaks and rate for one habit. A daily habit counts days; a weekly one counts weeks in
// which it was done at least perWeek times. The current period counts once it is met.
function statsOf(habit) {
  const done = new Set(ticks[habit.name] ?? []);
  const now = today();
  if (habit.perWeek === 7) {
    let d = done.has(dayKey(now)) ? now : addDays(now, -1);
    let current = 0;
    while (done.has(dayKey(d))) {
      current += 1;
      d = addDays(d, -1);
    }
    let longest = 0;
    let run = 0;
    let prev = '';
    for (const k of [...done].sort()) {
      const [y, m, day] = k.split('-').map(Number);
      run = prev !== '' && dayKey(addDays(new Date(y, m - 1, day), -1)) === prev ? run + 1 : 1;
      longest = Math.max(longest, run);
      prev = k;
    }
    let hits = 0;
    for (let i = 0; i < 30; i += 1) if (done.has(dayKey(addDays(now, -i)))) hits += 1;
    return { current, longest, rate: hits / 30, unit: 'day', window: '30-day rate' };
  }
  const perWeek = new Map();
  for (const k of done) {
    const [y, m, day] = k.split('-').map(Number);
    const w = dayKey(mondayOf(new Date(y, m - 1, day)));
    perWeek.set(w, (perWeek.get(w) ?? 0) + 1);
  }
  const met = (monday) => (perWeek.get(dayKey(monday)) ?? 0) >= habit.perWeek;
  const thisWeek = mondayOf(now);
  let w = met(thisWeek) ? thisWeek : addDays(thisWeek, -7);
  let current = 0;
  while (met(w)) {
    current += 1;
    w = addDays(w, -7);
  }
  let longest = 0;
  let run = 0;
  for (let i = 60; i >= 0; i -= 1) {
    run = met(addDays(thisWeek, -7 * i)) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let hits = 0;
  for (let i = 1; i <= 12; i += 1) if (met(addDays(thisWeek, -7 * i))) hits += 1;
  return { current, longest, rate: hits / 12, unit: 'week', window: '12-week rate' };
}

function toggle(name, key) {
  const days = ticks[name] ?? [];
  ticks[name] = days.includes(key) ? days.filter((d) => d !== key) : [...days, key];
  save();
  render(`${name}|${key}`);
}

function renderList(focusId) {
  const now = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(now, i - 6));
  const letter = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });
  const key = dayKey(now);
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  let doneToday = 0;
  document.getElementById('list').replaceChildren(
    ...habits.map((habit) => {
      const done = new Set(ticks[habit.name] ?? []);
      if (done.has(key)) doneToday += 1;
      const s = statsOf(habit);
      const li = document.createElement('li');
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'pick';
      pick.setAttribute('aria-pressed', String(habit.name === chosen));
      pick.textContent = habit.name;
      pick.dataset.dashPrivate = '';
      pick.addEventListener('click', () => {
        chosen = habit.name;
        render(`pick|${habit.name}`);
      });
      if (focusId === `pick|${habit.name}`) focus = pick;
      const meta = document.createElement('span');
      meta.className = 'meta';
      const weekCount = days.filter((d) => d >= mondayOf(now) && done.has(dayKey(d))).length;
      meta.textContent =
        habit.perWeek === 7
          ? `${s.current} d streak`
          : `${weekCount}/${habit.perWeek} this week · ${s.current} wk`;
      const row = document.createElement('span');
      row.className = 'days';
      for (const d of days) {
        const k = dayKey(d);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'day';
        b.textContent = letter.format(d);
        b.setAttribute('aria-pressed', String(done.has(k)));
        b.setAttribute('aria-label', `${habit.name}, ${k === key ? 'today' : fmtDay.format(d)}`);
        b.addEventListener('click', () => toggle(habit.name, k));
        if (focusId === `${habit.name}|${k}`) focus = b;
        row.append(b);
      }
      li.append(pick, meta, row);
      return li;
    }),
  );
  const daily = habits.filter((h) => h.perWeek === 7).length;
  document.getElementById('score').textContent =
    habits.length > 0 ? `${doneToday} of ${habits.length} today` : '';
  document.getElementById('day').textContent = daily > 0 ? 'Last 7 days' : 'This week';
  return focus;
}

function renderTabs(focusId) {
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  const names = ['All', ...habits.map((h) => h.name)];
  document.getElementById('tabs').replaceChildren(
    ...names.map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name;
      if (name !== 'All') b.dataset.dashPrivate = '';
      b.setAttribute('aria-pressed', String(name === chosen));
      b.addEventListener('click', () => {
        chosen = name;
        render(`tab|${name}`);
      });
      if (focusId === `tab|${name}`) focus = b;
      return b;
    }),
  );
  return focus;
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

// Level 0–4 for one day: done or not for a habit, the share of habits done for All.
function levelFor(key) {
  if (chosen !== 'All') return (ticks[chosen] ?? []).includes(key) ? 4 : 0;
  if (habits.length === 0) return 0;
  const n = habits.filter((h) => (ticks[h.name] ?? []).includes(key)).length;
  return n === 0 ? 0 : Math.max(1, Math.round((n / habits.length) * 4));
}

function renderMain() {
  const stats = document.getElementById('stats');
  const habit = habits.find((h) => h.name === chosen);
  const now = today();
  if (habit) {
    const s = statsOf(habit);
    stats.replaceChildren(
      stat('Current streak', plural(s.current, s.unit)),
      stat('Longest streak', plural(s.longest, s.unit)),
      stat(
        habit.perWeek === 7 ? s.window : `${s.window} (${habit.perWeek}/wk)`,
        `${Math.round(s.rate * 100)}%`,
      ),
    );
  } else {
    const all = habits.map(statsOf);
    const avg = all.length ? all.reduce((a, s) => a + s.rate, 0) / all.length : 0;
    const best = all.length ? Math.max(...all.map((s) => s.current)) : 0;
    const key = dayKey(now);
    const doneToday = habits.filter((h) => (ticks[h.name] ?? []).includes(key)).length;
    stats.replaceChildren(
      stat('Done today', `${doneToday} of ${habits.length}`),
      stat('Average rate', `${Math.round(avg * 100)}%`),
      stat('Best streak now', String(best)),
    );
  }

  // 53 columns of weeks, Monday at the top, ending with this week.
  const svg = document.getElementById('map');
  const cell = 12;
  const top = 14;
  const left = 0;
  const start = addDays(mondayOf(now), -52 * 7);
  svg.setAttribute('viewBox', `0 0 ${left + 53 * cell} ${top + 7 * cell}`);
  const nodes = [];
  let doneDays = 0;
  let lastMonth = -1;
  for (let w = 0; w < 53; w += 1) {
    const monday = addDays(start, w * 7);
    if (monday.getMonth() !== lastMonth && w < 51) {
      lastMonth = monday.getMonth();
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', String(left + w * cell));
      t.setAttribute('y', '10');
      t.textContent = fmtMonth.format(addDays(monday, 6));
      nodes.push(t);
    }
    for (let d = 0; d < 7; d += 1) {
      const day = addDays(monday, d);
      if (day > now) break;
      const key = dayKey(day);
      const level = levelFor(key);
      if (level > 0) doneDays += 1;
      const r = document.createElementNS(SVG, 'rect');
      r.setAttribute('x', String(left + w * cell));
      r.setAttribute('y', String(top + d * cell));
      r.setAttribute('width', String(cell - 2));
      r.setAttribute('height', String(cell - 2));
      r.setAttribute('rx', '2');
      r.setAttribute('class', `l${level}`);
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${fmtDay.format(day)}: ${level > 0 ? 'done' : 'not done'}`;
      r.append(title);
      nodes.push(r);
    }
  }
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `${chosen === 'All' ? 'All habits' : chosen} over the last year: ${plural(doneDays, 'day')} with a tick`,
  );
}

function render(focusId) {
  if (chosen !== 'All' && !habits.some((h) => h.name === chosen)) chosen = 'All';
  document.getElementById('empty').hidden = habits.length > 0;
  const a = renderList(focusId);
  const b = renderTabs(focusId);
  renderMain();
  (a ?? b)?.focus();
}

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  habits = habitsFrom(props);
  render();
});
render();
atMidnight();
