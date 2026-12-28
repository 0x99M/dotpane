// A cleaning planner kept in dash.storage: tasks by room with how often, how long and who,
// a freshness bar per room, a plan that fits the most overdue tasks into the minutes you have,
// and eight weeks of history.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 60;
const KEEP = 40;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);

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
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const mins = (n) => (n >= 60 ? `${Math.floor(n / 60)} h ${pad(n % 60)} min` : `${n} min`);

const START = [
  ['Wipe counters', 'Kitchen', 1, 5, 1],
  ['Clean the hob', 'Kitchen', 7, 10, 5],
  ['Mop the floor', 'Kitchen', 7, 15, 8],
  ['Clean the fridge', 'Kitchen', 30, 30, 26],
  ['Clean the toilet', 'Bathroom', 7, 10, 6],
  ['Clean the shower', 'Bathroom', 7, 20, 3],
  ['Wash bath mats', 'Bathroom', 14, 5, 16],
  ['Vacuum', 'Living room', 7, 20, 4],
  ['Dust shelves', 'Living room', 14, 15, 15],
  ['Change bed sheets', 'Bedroom', 7, 15, 2],
];

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 40) !== '')
    .map((t, i) => ({
      id: Number.isFinite(t.id) ? t.id : i + 1,
      name: str(t.name, 40),
      room: str(t.room, 24),
      every: int(t.every, 1, 365, 7),
      mins: int(t.mins, 1, 240, 15),
      who: str(t.who, 30),
      log: Array.isArray(t.log)
        ? [
            ...new Set(
              t.log
                .filter((d) => typeof d === 'string' && DATE.test(d.slice(0, 10)))
                .map((d) => d.slice(0, 10)),
            ),
          ]
            .sort()
            .slice(-KEEP)
        : [],
    }))
    .slice(0, MAX);
}

function peopleFrom(props) {
  const raw = Array.isArray(props.people) ? props.people : [];
  return [...new Set(raw.map((p) => str(p, 30)).filter(Boolean))].slice(0, 8);
}
function budgetFrom(props) {
  const n = Math.round(Number(props.minutes));
  return n >= 5 && n <= 480 ? n : 30;
}

let people = peopleFrom(dash.props);
let tasks = [];
try {
  const stored = await dash.storage.get('tasks');
  tasks =
    stored === undefined
      ? START.map(([name, room, every, m, ago], i) => ({
          id: i + 1,
          name,
          room,
          every,
          mins: m,
          who: '',
          log: [dayKey(addDays(today(), -ago))],
        }))
      : clean(stored);
} catch (err) {
  dash.log('could not read tasks:', err.code ?? err);
}
let view = 'rooms';
let editing = 0;
let budget = budgetFrom(dash.props);
let planWho = '';
/** @type {number[]} */
let planIds = [];
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('tasks', tasks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const lastOf = (t) => t.log[t.log.length - 1] ?? '';
const doneToday = (t) => lastOf(t) === dayKey(today());
const since = (t) => (lastOf(t) ? between(parseDay(lastOf(t)), today()) : Infinity);
const left = (t) => (lastOf(t) ? t.every - since(t) : 0);
// 1 just after the task was done, falling to 0 on the day it is due.
const fresh = (t) => (lastOf(t) ? Math.max(0, Math.min(1, 1 - since(t) / t.every)) : 0);
const urgency = (t) => (lastOf(t) ? since(t) / t.every : 99);

function dueText(t) {
  if (doneToday(t)) return 'done today';
  if (!lastOf(t)) return 'never done';
  const n = left(t);
  if (n < 0) return `${plural(-n, 'day')} late`;
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  return `in ${n} days`;
}

function toggle(t) {
  const key = dayKey(today());
  t.log = doneToday(t) ? t.log.slice(0, -1) : [...t.log, key].slice(-KEEP);
  save();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['sub'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  if (cls === 'pick') b.dataset.dashPrivate = '';
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
function svg(tag, attrs) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
function bar(share, label) {
  const track = el('span', 'track');
  const fill = el('span', 'fill');
  fill.style.width = `${Math.round(share * 100)}%`;
  track.append(fill);
  track.setAttribute('role', 'img');
  track.setAttribute('aria-label', label);
  return track;
}

function row(t, focusId) {
  const done = doneToday(t);
  const n = left(t);
  const li = el('li', done ? 'done' : n < 0 ? 'late' : n === 0 ? 'today' : '');
  const pick = btn(
    t.name,
    'pick',
    () => {
      editing = t.id;
      fill(t);
      render();
      $('name').focus();
    },
    `Edit ${t.name}`,
  );
  pick.setAttribute('aria-current', String(t.id === editing));
  const b = btn(
    done ? '✓' : 'Done',
    'done-btn',
    () => {
      toggle(t);
      render(t.id);
    },
    done ? `Undo ${t.name}` : `${t.name} done`,
  );
  b.id = `d${t.id}`;
  b.setAttribute('aria-pressed', String(done));
  const sub = [
    view === 'plan' ? t.room : '',
    dueText(t),
    `every ${t.every} d`,
    mins(t.mins),
    t.who || '',
  ];
  li.append(pick, b, el('span', 'sub', sub.filter(Boolean).join(' · ')));
  if (t.id === focusId) setTimeout(() => $(`d${t.id}`)?.focus(), 0);
  return li;
}

function roomsOf() {
  const map = new Map();
  for (const t of tasks) {
    const k = t.room || 'Other';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(t);
  }
  return [...map.entries()].map(([room, list]) => ({
    room,
    list,
    fresh: list.reduce((s, t) => s + fresh(t), 0) / list.length,
  }));
}

function renderRooms(focusId) {
  const nodes = [];
  for (const r of roomsOf().sort((a, b) => a.fresh - b.fresh || a.room.localeCompare(b.room))) {
    const head = el('div', 'roomhead');
    const pct = Math.round(r.fresh * 100);
    head.append(
      el('h3', '', r.room),
      bar(r.fresh, `${r.room}: ${pct}% fresh`),
      el('span', 'pct', `${pct}%`),
    );
    const ul = el('ul');
    ul.append(...[...r.list].sort((a, b) => left(a) - left(b)).map((t) => row(t, focusId)));
    nodes.push(head, ul);
  }
  if (tasks.length === 0) nodes.push(el('p', 'note', 'No tasks yet. Add one with the form.'));
  return nodes;
}

// Greedy: the most overdue first, skipping any task that no longer fits the minutes left.
function makePlan() {
  const mine = (t) => planWho === '' || t.who === '' || t.who === planWho;
  const due = tasks
    .filter((t) => mine(t) && !doneToday(t) && left(t) <= 1)
    .sort((a, b) => urgency(b) - urgency(a));
  let room = budget;
  planIds = [];
  for (const t of due)
    if (t.mins <= room) {
      planIds.push(t.id);
      room -= t.mins;
    }
}

function renderPlan(focusId) {
  const controls = el('div', 'controls');
  const m = /** @type {HTMLInputElement} */ (el('input'));
  m.type = 'number';
  m.min = '5';
  m.max = '480';
  m.value = String(budget);
  m.setAttribute('aria-label', 'Minutes you have');
  m.addEventListener('change', () => {
    const n = Math.round(Number(m.value));
    if (n >= 5 && n <= 480) budget = n;
    makePlan();
    render();
  });
  const who = /** @type {HTMLSelectElement} */ (el('select'));
  who.setAttribute('aria-label', 'Plan for');
  for (const [v, text] of [['', 'everyone'], ...people.map((p) => [p, p])]) {
    const o = /** @type {HTMLOptionElement} */ (el('option', '', text));
    o.value = v;
    who.append(o);
  }
  who.value = people.includes(planWho) ? planWho : '';
  who.addEventListener('change', () => {
    planWho = who.value;
    makePlan();
    render();
  });
  const again = btn('New plan', '', () => {
    makePlan();
    render();
  });
  controls.append(el('span', '', 'I have'), m, el('span', '', 'min, plan for'), who, again);

  const picked = planIds.map((id) => tasks.find((t) => t.id === id)).filter(Boolean);
  const total = picked.reduce((s, t) => s + t.mins, 0);
  const open = picked.filter((t) => !doneToday(t));
  const ul = el('ul');
  ul.append(...picked.map((t) => row(t, focusId)));
  const foot = el('div', 'planfoot');
  foot.append(
    el('span', '', `${mins(total)} of ${mins(budget)} · ${plural(picked.length, 'task')}`),
  );
  if (open.length > 0)
    foot.append(
      btn('All done', 'go', () => {
        for (const t of open) toggle(t);
        render();
      }),
    );
  const nodes = [controls, ul, foot];
  if (picked.length === 0) nodes.splice(1, 1, el('p', 'note', 'Nothing due that fits. Well done.'));
  const rest = tasks.filter((t) => !planIds.includes(t.id) && !doneToday(t) && left(t) <= 0).length;
  if (rest > 0)
    nodes.push(
      el(
        'p',
        'note',
        `${plural(rest, 'more task')} due that did not fit or are not for this person.`,
      ),
    );
  return nodes;
}

function renderHistory() {
  const now = today();
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const first = addDays(monday, -7 * 7);
  const byDay = new Map();
  for (const t of tasks)
    for (const d of t.log) {
      const v = byDay.get(d) ?? { n: 0, m: 0 };
      byDay.set(d, { n: v.n + 1, m: v.m + t.mins });
    }
  const cal = svg('svg', { viewBox: '0 0 158 122', class: 'cal', role: 'img' });
  let total = 0;
  ['Mon', 'Wed', 'Fri', 'Sun'].forEach((w, i) => {
    const tx = svg('text', { x: 0, y: i * 32 + 10, class: 'wd' });
    tx.textContent = w;
    cal.append(tx);
  });
  for (let w = 0; w < 8; w += 1)
    for (let d = 0; d < 7; d += 1) {
      const date = addDays(first, w * 7 + d);
      if (date > now) continue;
      const v = byDay.get(dayKey(date)) ?? { n: 0, m: 0 };
      total += v.n;
      const r = svg('rect', {
        x: 30 + w * 16,
        y: d * 16,
        width: 13,
        height: 13,
        rx: 2,
        class: `l${v.n === 0 ? 0 : v.n === 1 ? 1 : v.n <= 3 ? 2 : 3}`,
      });
      const tt = svg('title', {});
      tt.textContent = `${fmtDay.format(date)}: ${plural(v.n, 'task')}, ${mins(v.m)}`;
      r.append(tt);
      cal.append(r);
    }
  cal.setAttribute('aria-label', `Last eight weeks: ${plural(total, 'task')} done`);

  // Minutes per person over the last four weeks (the person a task belongs to).
  const from = dayKey(addDays(now, -27));
  const per = new Map();
  for (const t of tasks)
    for (const d of t.log)
      if (d >= from) per.set(t.who || 'Anyone', (per.get(t.who || 'Anyone') ?? 0) + t.mins);
  const top = Math.max(1, ...per.values());
  const who = el('ul', 'who');
  for (const [p, m] of [...per.entries()].sort((a, b) => b[1] - a[1])) {
    const li = el('li');
    li.append(el('span', 'wname', p), bar(m / top, `${p}: ${mins(m)}`), el('span', 'pct', mins(m)));
    who.append(li);
  }

  const entries = [];
  for (const t of tasks) for (const d of t.log) entries.push({ t, d });
  entries.sort((a, b) => b.d.localeCompare(a.d) || a.t.name.localeCompare(b.t.name));
  const log = el('ul', 'log');
  for (const { t, d } of entries.slice(0, 40)) {
    const li = el('li');
    li.append(
      el('span', 'ld', between(parseDay(d), now) === 0 ? 'Today' : fmtDay.format(parseDay(d))),
      el('span', 'lt', `${t.name}${t.room ? ` · ${t.room}` : ''}`),
      btn(
        '×',
        'undo',
        () => {
          t.log = t.log.filter((x) => x !== d);
          save();
          render();
        },
        `Remove ${t.name} on ${d}`,
      ),
    );
    log.append(li);
  }
  const top2 = el('div', 'histtop');
  const left2 = el('div');
  left2.append(el('h3', '', 'Last eight weeks'), cal);
  const right2 = el('div');
  right2.append(el('h3', '', 'Minutes in four weeks'), who);
  if (per.size === 0) right2.append(el('p', 'note', 'Nothing done yet.'));
  top2.append(left2, right2);
  return [top2, el('h3', '', 'Recently done'), log];
}

function fill(t) {
  $('name').value = t?.name ?? '';
  $('room').value = t?.room ?? '';
  $('every').value = String(t?.every ?? 7);
  $('mins').value = String(t?.mins ?? 15);
  fillWho(t?.who ?? '');
  $('last').value = t ? '' : dayKey(today());
}

function fillWho(value) {
  const sel = $('who');
  const names = [...people];
  if (value && !names.includes(value)) names.push(value);
  sel.replaceChildren(
    ...[['', 'Anyone'], ...names.map((p) => [p, p])].map(([v, text]) => {
      const o = /** @type {HTMLOptionElement} */ (el('option', '', text));
      o.value = v;
      return o;
    }),
  );
  sel.value = value;
}

function render(focusId) {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const due = tasks.filter((t) => !doneToday(t) && left(t) <= 0);
  $('summary').textContent =
    due.length > 0
      ? `${due.length} due · ${mins(due.reduce((s, t) => s + t.mins, 0))} of work`
      : 'All caught up';
  $('main').replaceChildren(
    ...(view === 'rooms'
      ? renderRooms(focusId)
      : view === 'plan'
        ? renderPlan(focusId)
        : renderHistory()),
  );
  $('rooms').replaceChildren(
    ...[...new Set(tasks.map((t) => t.room).filter(Boolean))].map((r) => {
      const o = /** @type {HTMLOptionElement} */ (el('option'));
      o.value = r;
      return o;
    }),
  );
  const t = tasks.find((x) => x.id === editing);
  if (!t) editing = 0;
  $('ftitle').textContent = t ? `Edit ${t.name}` : 'Add a task';
  $('submit').textContent = t ? 'Save' : 'Add';
  $('cancel').hidden = !t;
  $('del').hidden = !t;
  $('last').hidden = Boolean(t);
  $('lastlabel').hidden = Boolean(t);
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'rooms';
    if (view === 'plan') makePlan();
    render();
  });

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const every = Math.round(Number($('every').value));
  const m = Math.round(Number($('mins').value));
  if (name === '' || !(every >= 1 && every <= 365) || !(m >= 1 && m <= 240)) return;
  const fields = {
    name,
    room: str($('room').value, 24),
    every,
    mins: m,
    who: str($('who').value, 30),
  };
  const t = tasks.find((x) => x.id === editing);
  if (t) Object.assign(t, fields);
  else if (tasks.length < MAX) {
    const last = String($('last').value);
    const id = Math.max(0, ...tasks.map((x) => x.id)) + 1;
    tasks.push({ id, ...fields, log: DATE.test(last) && last <= dayKey(today()) ? [last] : [] });
  }
  editing = 0;
  fill(undefined);
  save();
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  tasks = tasks.filter((x) => x.id !== editing);
  planIds = planIds.filter((id) => id !== editing);
  editing = 0;
  fill(undefined);
  save();
  render();
});

function atMidnight() {
  setTimeout(
    () => {
      if (view === 'plan') makePlan();
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  people = peopleFrom(props);
  budget = budgetFrom(props);
  if (planWho && !people.includes(planWho)) planWho = '';
  makePlan();
  fillWho(editing ? (tasks.find((t) => t.id === editing)?.who ?? '') : '');
  render();
});
fill(undefined);
render();
atMidnight();
