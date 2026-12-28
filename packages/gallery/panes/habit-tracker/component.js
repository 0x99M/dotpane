// Up to five daily habits: tick each one off today, see this week's ticks and the current
// streak. Ticks are kept in dash.storage as dates, so they are still there after a reload.
const list = document.getElementById('list');
const KEEP_DAYS = 400; // older ticks are dropped so the stored value stays small
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);

function habitsFrom(props) {
  const raw = Array.isArray(props.habits) ? props.habits : [];
  const names = raw.map((h) => String(h).trim().slice(0, 60)).filter((h) => h !== '');
  return [...new Set(names)].slice(0, 5);
}

// Stored data comes back as whatever was saved; keep only arrays of date strings.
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
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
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

// Days in a row up to today; a habit not yet ticked today still counts from yesterday.
function streak(done) {
  let d = today();
  if (!done.has(dayKey(d))) d = addDays(d, -1);
  let n = 0;
  while (done.has(dayKey(d))) {
    n += 1;
    d = addDays(d, -1);
  }
  return n;
}

function toggle(name) {
  const key = dayKey(today());
  const days = ticks[name] ?? [];
  ticks[name] = days.includes(key) ? days.filter((d) => d !== key) : [...days, key];
  save();
  render(name);
}

function render(focusName) {
  const now = today();
  const key = dayKey(now);
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const label = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const short = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
  document.getElementById('day').textContent = `Today · ${label.format(now)}`;
  document.getElementById('empty').hidden = habits.length > 0;

  let doneToday = 0;
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  list.replaceChildren(
    ...habits.map((name) => {
      const done = new Set(ticks[name] ?? []);
      const isDone = done.has(key);
      if (isDone) doneToday += 1;
      const li = document.createElement('li');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tick';
      button.setAttribute('aria-pressed', String(isDone));
      button.setAttribute('aria-label', `${name}, done today`);
      button.textContent = isDone ? '✓' : '';
      button.addEventListener('click', () => toggle(name));
      if (name === focusName) focus = button;

      const title = document.createElement('span');
      title.className = 'name';
      title.textContent = name;
      title.dataset.dashPrivate = '';

      const dots = document.createElement('span');
      dots.className = 'week';
      for (const d of week) {
        const dot = document.createElement('span');
        const k = dayKey(d);
        dot.className = done.has(k) ? 'dot on' : k > key ? 'dot later' : 'dot';
        dot.title = `${short.format(d)}: ${done.has(k) ? 'done' : 'not done'}`;
        dots.append(dot);
      }
      dots.setAttribute(
        'aria-label',
        `This week: ${week.filter((d) => done.has(dayKey(d))).length} of 7 days`,
      );

      const count = streak(done);
      const run = document.createElement('span');
      run.className = 'streak';
      run.textContent = `${count} d`;
      run.title = `Streak: ${count} day${count === 1 ? '' : 's'} in a row`;

      li.append(button, title, run, dots);
      return li;
    }),
  );
  document.getElementById('score').textContent =
    habits.length > 0 ? `${doneToday} of ${habits.length} done` : '';
  focus?.focus();
}

// Draw again just after midnight, so a pane left open starts the new day empty.
function atMidnight() {
  const next = addDays(new Date(), 1);
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    next.getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  habits = habitsFrom(props);
  render();
});
render();
atMidnight();
