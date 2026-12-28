// A small Gantt timeline kept in dash.storage: tasks are bars from a start date for a number of
// days, over a window of a few weeks that starts on a Monday, with a line for today. Done tasks
// are ticked, and a task past its end that is not done is marked late.
const rowsList = document.getElementById('rows');
const scale = document.getElementById('scale');
const chart = document.getElementById('chart');
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('name'));
const startInput = /** @type {HTMLInputElement} */ (document.getElementById('start'));
const daysInput = /** @type {HTMLInputElement} */ (document.getElementById('days'));
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY = 86_400_000;
const MAX_TASKS = 30;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const daysBetween = (a, b) => Math.round((b.getTime() - a.getTime()) / DAY);
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const pct = (f) => `${(f * 100).toFixed(2)}%`;

function weeksFrom(props) {
  const n = Math.round(Number(props.weeks));
  return Number.isFinite(n) ? Math.min(12, Math.max(1, n)) : 4;
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => t && typeof t.name === 'string' && DATE.test(t.start))
    .slice(0, MAX_TASKS)
    .map((t, i) => ({
      id: Number.isFinite(t.id) ? t.id : i + 1,
      name: t.name.slice(0, 60),
      start: t.start,
      days: Math.min(365, Math.max(1, Math.round(Number(t.days)) || 1)),
      done: t.done === true,
    }));
}

// A first run shows a small example project around today.
function example() {
  const t = today();
  const at = (n) => dayKey(addDays(t, n));
  return [
    { id: 1, name: 'Research', start: at(-8), days: 5, done: true },
    { id: 2, name: 'Design', start: at(-3), days: 6, done: false },
    { id: 3, name: 'Build', start: at(2), days: 10, done: false },
    { id: 4, name: 'Test', start: at(10), days: 4, done: false },
    { id: 5, name: 'Launch', start: at(15), days: 1, done: false },
  ];
}

let tasks = [];
try {
  const saved = await dash.storage.get('tasks');
  tasks = saved === undefined ? example() : clean(saved);
} catch (err) {
  dash.log('could not read the tasks:', err.code ?? err);
}
let nextId = 1 + Math.max(0, ...tasks.map((t) => t.id));
let weeks = weeksFrom(dash.props);
let offset = 0; // weeks from this week
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('tasks', tasks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render(focusId) {
  // With three weeks or more, last week stays in view.
  const from = addDays(mondayOf(today()), (offset - (weeks >= 3 ? 1 : 0)) * 7);
  const span = weeks * 7;
  const to = addDays(from, span - 1);
  const f = (d) => daysBetween(from, d) / span;
  document.getElementById('range').textContent = `${fmt.format(from)} – ${fmt.format(to)}`;
  chart.style.setProperty('--weeks', String(weeks));

  // Week labels, every week or every other week when there are many.
  const step = weeks > 6 ? 2 : 1;
  const labels = [];
  for (let w = 0; w < weeks; w += step) {
    const tick = document.createElement('span');
    tick.style.left = pct(w / weeks);
    tick.textContent = fmt.format(addDays(from, w * 7));
    labels.push(tick);
  }
  scale.replaceChildren(...labels);

  const t = today();
  const nowAt = (daysBetween(from, t) + 0.5) / span;
  const showNow = nowAt >= 0 && nowAt <= 1;
  chart.style.setProperty('--f', String(nowAt));

  let late = 0;
  const sorted = [...tasks].sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
  rowsList.replaceChildren(
    ...sorted.map((task) => {
      const start = parseDay(task.start);
      const end = addDays(start, task.days - 1);
      const isLate = !task.done && end < t;
      if (isLate) late += 1;
      const li = document.createElement('li');
      const label = document.createElement('div');
      label.className = 'label';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `c${String(task.id)}`;
      box.checked = task.done;
      box.addEventListener('change', () => {
        task.done = box.checked;
        save();
        render(box.id);
      });
      const name = document.createElement('label');
      name.htmlFor = box.id;
      name.textContent = task.name;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete ${task.name}`);
      del.addEventListener('click', () => {
        tasks = tasks.filter((x) => x !== task);
        save();
        render();
        nameInput.focus();
      });
      label.append(box, name, del);

      const track = document.createElement('div');
      track.className = 'track';
      const bar = document.createElement('div');
      bar.className = `bar${task.done ? ' done' : ''}${isLate ? ' late' : ''}`;
      const left = Math.max(0, f(start));
      const right = Math.min(1, f(addDays(end, 1)));
      bar.hidden = right <= 0 || left >= 1;
      bar.style.left = pct(left);
      bar.style.width = pct(Math.max(0, right - left));
      const when = `${fmt.format(start)} – ${fmt.format(end)}, ${String(task.days)} d${task.done ? ', done' : isLate ? ', late' : ''}`;
      bar.title = `${task.name}: ${when}`;
      track.setAttribute('aria-label', when);
      track.setAttribute('role', 'img');
      track.append(bar);
      if (showNow) {
        const line = document.createElement('div');
        line.className = 'now';
        track.append(line);
      }
      li.className = isLate ? 'late' : task.done ? 'done' : '';
      li.append(label, track);
      return li;
    }),
  );
  document.getElementById('empty').hidden = tasks.length > 0;
  chart.hidden = tasks.length === 0;
  const done = tasks.filter((x) => x.done).length;
  document.getElementById('summary').textContent =
    tasks.length === 0
      ? ''
      : `${String(done)}/${String(tasks.length)} done${late ? ` · ${String(late)} late` : ''}`;
  if (focusId) document.getElementById(focusId)?.focus();
}

document.getElementById('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  const days = Math.round(Number(daysInput.value));
  if (name === '' || !DATE.test(startInput.value) || !(days >= 1)) {
    nameInput.focus();
    return;
  }
  if (tasks.length >= MAX_TASKS) return;
  tasks.push({
    id: nextId++,
    name: name.slice(0, 60),
    start: startInput.value,
    days: Math.min(days, 365),
    done: false,
  });
  nameInput.value = '';
  save();
  render();
  nameInput.focus();
});

document.getElementById('prev').addEventListener('click', () => {
  offset -= 1;
  render();
});
document.getElementById('next').addEventListener('click', () => {
  offset += 1;
  render();
});
document.getElementById('today').addEventListener('click', () => {
  offset = 0;
  render();
});

// Move the today line after midnight.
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
  weeks = weeksFrom(props);
  render();
});
startInput.value = dayKey(today());
render();
atMidnight();
