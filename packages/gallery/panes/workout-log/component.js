// Logs today's exercises as sets × reps with an optional weight, and shows what you did the
// last time for each one. The log is kept in dash.storage for two weeks.
const list = document.getElementById('list');
const nameIn = /** @type {HTMLInputElement} */ (document.getElementById('name'));
const setsIn = /** @type {HTMLInputElement} */ (document.getElementById('sets'));
const repsIn = /** @type {HTMLInputElement} */ (document.getElementById('reps'));
const weightIn = /** @type {HTMLInputElement} */ (document.getElementById('weight'));
const KEEP_DAYS = 14;
const MAX_PER_DAY = 30;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fromKey = (k) =>
  new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8)));
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

// A whole number (or a half for weights) in range, or 0.
function num(value, max, step = 1) {
  const n = Math.round(Number(value) / step) * step;
  return Number.isFinite(n) && n > 0 && n <= max ? n : 0;
}

function cleanEntry(e) {
  if (e === null || typeof e !== 'object') return null;
  const name = typeof e.name === 'string' ? e.name.trim().slice(0, 40) : '';
  const sets = num(e.sets, 99);
  const reps = num(e.reps, 999);
  if (name === '' || sets === 0 || reps === 0) return null;
  return { name, sets, reps, weight: num(e.weight, 2000, 0.5) };
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, entries] of Object.entries(value))
    if (DATE.test(day) && Array.isArray(entries))
      out[day] = entries.map(cleanEntry).filter(Boolean).slice(0, MAX_PER_DAY);
  return out;
}

let unit = dash.props.unit === 'lb' ? 'lb' : 'kg';
let suggestions = Array.isArray(dash.props.exercises) ? dash.props.exercises.map(String) : [];
let log = {};
try {
  log = clean(await dash.storage.get('log'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS));
    log = Object.fromEntries(
      Object.entries(log).filter(([day, entries]) => day >= oldest && entries.length > 0),
    );
    dash.storage.set('log', log).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const describe = (e) => `${e.sets} × ${e.reps}${e.weight > 0 ? ` · ${e.weight} ${unit}` : ''}`;

// The latest earlier day with this exercise, as text, or ''.
function lastTime(name, before) {
  const days = Object.keys(log)
    .filter((d) => d < before)
    .sort()
    .reverse();
  for (const day of days) {
    const found = log[day].findLast((e) => e.name.toLowerCase() === name.toLowerCase());
    if (found) return `Last: ${describe(found)} on ${fmtWeekday.format(fromKey(day))}`;
  }
  return '';
}

function add() {
  const entry = cleanEntry({
    name: nameIn.value,
    sets: setsIn.value,
    reps: repsIn.value,
    weight: weightIn.value,
  });
  if (!entry) {
    nameIn.focus();
    return;
  }
  const key = dayKey(today());
  const entries = log[key] ?? [];
  if (entries.length >= MAX_PER_DAY) return;
  log[key] = [...entries, entry];
  nameIn.value = '';
  save();
  render();
  nameIn.focus();
}

function render() {
  const now = today();
  const key = dayKey(now);
  const entries = log[key] ?? [];
  document.getElementById('day').textContent = `Today · ${fmtDay.format(now)}`;
  weightIn.placeholder = unit;
  const sets = entries.reduce((sum, e) => sum + e.sets, 0);
  const names = new Set(entries.map((e) => e.name.toLowerCase()));
  document.getElementById('total').textContent =
    entries.length > 0 ? `${names.size} exercise${names.size === 1 ? '' : 's'} · ${sets} sets` : '';
  document.getElementById('empty').hidden = entries.length > 0;

  const known = new Set([
    ...suggestions,
    ...Object.values(log).flatMap((d) => d.map((e) => e.name)),
  ]);
  document.getElementById('names').replaceChildren(
    ...[...known].slice(0, 50).map((n) => {
      const option = document.createElement('option');
      option.value = n;
      return option;
    }),
  );

  list.replaceChildren(
    ...entries.map((e, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = e.name;
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = describe(e);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${e.name} ${describe(e)}`);
      remove.addEventListener('click', () => {
        log[key] = entries.filter((_, j) => j !== i);
        save();
        render();
        nameIn.focus();
      });
      const last = document.createElement('span');
      last.className = 'last';
      last.textContent = lastTime(e.name, key);
      li.append(name, detail, remove, last);
      return li;
    }),
  );
}

document.getElementById('add').addEventListener('click', add);
for (const input of [nameIn, setsIn, repsIn, weightIn])
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });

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
  unit = props.unit === 'lb' ? 'lb' : 'kg';
  suggestions = Array.isArray(props.exercises) ? props.exercises.map(String) : [];
  render();
});
render();
atMidnight();
