// Cleaning tasks by room kept in dash.storage, each with how often it needs doing in days.
// Sorted by when they are due; Done moves a task to its next day.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 60;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const day = (v) => (typeof v === 'string' && DATE.test(v) ? v : '');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// A first list so the pane is useful straight away; spread out so not everything is due today.
const START = [
  ['Wipe counters', 'Kitchen', 1, 1],
  ['Clean the hob', 'Kitchen', 7, 5],
  ['Mop the floor', 'Kitchen', 7, 8],
  ['Clean the toilet', 'Bathroom', 7, 6],
  ['Clean the shower', 'Bathroom', 7, 3],
  ['Vacuum', 'Living room', 7, 4],
  ['Dust shelves', 'Living room', 14, 15],
  ['Change bed sheets', 'Bedroom', 7, 2],
];

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 40) !== '')
    .map((t, i) => ({
      id: Number.isFinite(t.id) ? t.id : i + 1,
      name: str(t.name, 40),
      room: str(t.room, 24),
      every: Number.isInteger(t.every) && t.every >= 1 && t.every <= 365 ? t.every : 7,
      last: day(t.last),
      prev: day(t.prev),
    }))
    .slice(0, MAX);
}

let tasks = [];
try {
  const stored = await dash.storage.get('tasks');
  tasks =
    stored === undefined
      ? START.map(([name, room, every, ago], i) => ({
          id: i + 1,
          name,
          room,
          every,
          last: dayKey(addDays(today(), -ago)),
          prev: '',
        }))
      : clean(stored);
} catch (err) {
  dash.log('could not read tasks:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('tasks', tasks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Days until due: negative when late, 0 today. A task never done is due today.
const left = (t) => (t.last ? between(today(), addDays(parseDay(t.last), t.every)) : 0);

function dueText(t) {
  const n = left(t);
  if (t.last === dayKey(today())) return `done today, next in ${plural(t.every, 'day')}`;
  if (!t.last) return 'never done, due now';
  if (n < 0) return `${plural(-n, 'day')} late`;
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  return `in ${n} days`;
}

function toggle(t) {
  const key = dayKey(today());
  if (t.last === key) {
    t.last = t.prev;
    t.prev = '';
  } else {
    t.prev = t.last;
    t.last = key;
  }
  save();
  render(t.id);
}

function remove(t, b) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = '×';
    }, 3000);
    return;
  }
  tasks = tasks.filter((x) => x.id !== t.id);
  save();
  render();
}

function render(focusId) {
  const key = dayKey(today());
  const order = (t) => (t.last === key ? 1000 + t.every : left(t));
  const sorted = [...tasks].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  const due = tasks.filter((t) => t.last !== key && left(t) <= 0).length;
  $('due').textContent = due > 0 ? `${due} due` : tasks.length > 0 ? 'all done' : '';
  $('empty').hidden = tasks.length > 0;
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  $('list').replaceChildren(
    ...sorted.map((t) => {
      const n = left(t);
      const done = t.last === key;
      const li = document.createElement('li');
      li.className = done ? 'done' : n < 0 ? 'late' : n === 0 ? 'today' : '';
      const name = document.createElement('span');
      name.className = 'name';
      name.dataset.dashPrivate = '';
      name.textContent = t.name;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = [t.room, dueText(t)].filter(Boolean).join(' · ');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'done-btn';
      b.textContent = done ? '✓' : 'Done';
      b.setAttribute('aria-pressed', String(done));
      b.setAttribute('aria-label', done ? `Undo ${t.name}` : `${t.name} done`);
      b.addEventListener('click', () => toggle(t));
      if (t.id === focusId) focus = b;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'del';
      x.textContent = '×';
      x.setAttribute('aria-label', `Delete ${t.name}`);
      x.addEventListener('click', () => remove(t, x));
      li.append(name, b, x, when);
      return li;
    }),
  );
  focus?.focus();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const every = Math.round(Number($('every').value));
  if (name === '' || !(every >= 1 && every <= 365) || tasks.length >= MAX) return;
  const id = Math.max(0, ...tasks.map((t) => t.id)) + 1;
  tasks.push({ id, name, room: str($('room').value, 24), every, last: '', prev: '' });
  $('name').value = '';
  save();
  render();
  $('name').focus();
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

dash.onProps(() => render());
render();
atMidnight();
