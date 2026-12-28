// A Gantt chart kept in dash.storage: tasks and milestones with progress, each able to wait for
// another task (drawn as an arrow, and moved along when that task moves), day/week/month zoom,
// a today line, late tasks marked, and an editor for the chosen task.
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY = 86_400_000;
const ROW = 28;
const HEAD = 22;
const MAX_TASKS = 40;
const ZOOMS = ['Days', 'Weeks', 'Months'];

const $ = (id) => document.getElementById(id);
const names = $('names');
const lanes = $('lanes');
const editor = $('editor');
const note = $('note');
const f = {
  name: /** @type {HTMLInputElement} */ ($('e-name')),
  start: /** @type {HTMLInputElement} */ ($('e-start')),
  days: /** @type {HTMLInputElement} */ ($('e-days')),
  progress: /** @type {HTMLInputElement} */ ($('e-progress')),
  dep: /** @type {HTMLSelectElement} */ ($('e-dep')),
  ms: /** @type {HTMLInputElement} */ ($('e-ms')),
};
const delButton = $('e-delete');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / DAY);
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });
const pct = (x) => `${(x * 100).toFixed(3)}%`;
const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

function clean(value) {
  if (!Array.isArray(value)) return [];
  const out = value
    .filter((t) => t && typeof t.name === 'string' && DATE.test(t.start))
    .slice(0, MAX_TASKS)
    .map((t, i) => ({
      id: Number.isFinite(t.id) ? t.id : i + 1,
      name: t.name.slice(0, 60),
      start: t.start,
      days: clampInt(t.days, 1, 365, 1),
      progress: clampInt(t.progress, 0, 100, 0),
      dep: Number.isFinite(t.dep) ? t.dep : 0,
      ms: t.ms === true,
    }));
  const ids = new Set(out.map((t) => t.id));
  for (const t of out) if (!ids.has(t.dep) || t.dep === t.id) t.dep = 0;
  return out;
}

function example() {
  const t = today();
  const at = (n) => dayKey(addDays(t, n));
  return [
    { id: 1, name: 'Research', start: at(-8), days: 5, progress: 100, dep: 0, ms: false },
    { id: 2, name: 'Design', start: at(-3), days: 6, progress: 60, dep: 1, ms: false },
    { id: 3, name: 'Build', start: at(3), days: 10, progress: 0, dep: 2, ms: false },
    { id: 4, name: 'Write docs', start: at(6), days: 8, progress: 0, dep: 2, ms: false },
    { id: 5, name: 'Test', start: at(13), days: 4, progress: 0, dep: 3, ms: false },
    { id: 6, name: 'Beta release', start: at(17), days: 1, progress: 0, dep: 5, ms: true },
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
let zoom = ZOOMS.includes(String(dash.props.zoom)) ? String(dash.props.zoom) : 'Weeks';
let autoShift = dash.props.autoShift !== false;
let offset = 0;
let chosen = 0;
let armed = false;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('tasks', tasks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const byId = (id) => tasks.find((t) => t.id === id);
// The day a task's dependents may start: the day after it ends, or a milestone's own day.
const endOf = (t) => addDays(parseDay(t.start), t.ms ? 0 : t.days);

// Push every task that starts before the task it waits for has ended. Returns how many moved.
function reschedule() {
  const moved = new Set();
  for (let pass = 0; pass < tasks.length; pass += 1) {
    let changed = false;
    for (const t of tasks) {
      const dep = byId(t.dep);
      if (!dep) continue;
      const earliest = endOf(dep);
      if (parseDay(t.start) < earliest) {
        t.start = dayKey(earliest);
        moved.add(t.id);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return moved.size;
}

// Tasks that wait (directly or not) on `id`, which may not become what `id` waits for.
function dependents(id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks)
      if (out.has(t.dep) && !out.has(t.id)) {
        out.add(t.id);
        grew = true;
      }
  }
  return out;
}

function windowOf() {
  const t = today();
  if (zoom === 'Days') {
    const from = addDays(mondayOf(t), offset * 7);
    return { from, span: 14 };
  }
  if (zoom === 'Weeks') {
    const from = addDays(mondayOf(t), -7 + offset * 28);
    return { from, span: 56 };
  }
  const from = new Date(t.getFullYear(), t.getMonth() - 1 + offset * 3, 1);
  return { from, span: between(from, new Date(from.getFullYear(), from.getMonth() + 6, 1)) };
}

function ticks(from, span) {
  const out = [];
  if (zoom === 'Days')
    for (let i = 0; i < span; i += 1) {
      const d = addDays(from, i);
      out.push({
        at: i,
        text: `${fmtWeekday.format(d)} ${String(d.getDate())}`,
        major: d.getDay() === 1,
      });
    }
  else if (zoom === 'Weeks')
    for (let i = 0; i < span; i += 7)
      out.push({ at: i, text: fmt.format(addDays(from, i)), major: true });
  else
    for (let m = 0; m < 6; m += 1) {
      const d = new Date(from.getFullYear(), from.getMonth() + m, 1);
      out.push({ at: between(from, d), text: fmtMonth.format(d), major: true });
    }
  return out;
}

function svg(tag, attrs) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function lateOf(t, now) {
  if (t.progress >= 100) return false;
  return t.ms ? parseDay(t.start) < now : endOf(t) <= now;
}

function render(focusId) {
  const now = today();
  const { from, span } = windowOf();
  const x = (d) => between(from, d) / span;
  const sorted = [...tasks].sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
  const rowOf = new Map(sorted.map((t, i) => [t.id, i]));
  const height = HEAD + sorted.length * ROW;
  const width = lanes.clientWidth || 600;

  $('range').textContent = `${fmt.format(from)} – ${fmt.format(addDays(from, span - 1))}`;
  for (const b of document.querySelectorAll('[data-zoom]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-zoom') === zoom));

  // Left column: one button per task.
  names.replaceChildren(
    ...sorted.map((t) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.id = `n${String(t.id)}`;
      b.textContent = `${t.ms ? '◆ ' : ''}${t.name}`;
      b.title = t.name;
      b.className = lateOf(t, now) ? 'late' : t.progress >= 100 ? 'done' : '';
      b.setAttribute('aria-pressed', String(t.id === chosen));
      b.addEventListener('click', () => choose(t.id === chosen ? 0 : t.id));
      li.append(b);
      return li;
    }),
  );

  // Right column: ticks, bars, today line and dependency arrows.
  const parts = [];
  for (const tk of ticks(from, span)) {
    const line = document.createElement('div');
    line.className = tk.major ? 'tick major' : 'tick';
    line.style.left = pct(tk.at / span);
    const label = document.createElement('span');
    label.textContent = tk.text;
    line.append(label);
    parts.push(line);
  }
  const nowX = (between(from, now) + 0.5) / span;
  if (nowX >= 0 && nowX <= 1) {
    const line = document.createElement('div');
    line.className = 'today';
    line.style.left = pct(nowX);
    parts.push(line);
  }
  let late = 0;
  for (const t of sorted) {
    const row = rowOf.get(t.id);
    const bar = document.createElement('div');
    const isLate = lateOf(t, now);
    if (isLate) late += 1;
    bar.className = `${t.ms ? 'ms' : 'task'}${isLate ? ' late' : ''}${t.progress >= 100 ? ' done' : ''}${t.id === chosen ? ' chosen' : ''}`;
    bar.style.top = `${String(HEAD + row * ROW + (t.ms ? 7 : 6))}px`;
    const start = parseDay(t.start);
    const when = t.ms
      ? `${t.name}: milestone on ${fmt.format(start)}${isLate ? ', missed' : t.progress >= 100 ? ', reached' : ''}`
      : `${t.name}: ${fmt.format(start)} – ${fmt.format(addDays(start, t.days - 1))}, ${String(t.progress)}% done${isLate ? ', late' : ''}`;
    bar.title = when;
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', when);
    if (t.ms) bar.style.left = pct((between(from, start) + 0.5) / span);
    else {
      const left = x(start);
      bar.style.left = pct(left);
      bar.style.width = pct(t.days / span);
      const fill = document.createElement('i');
      fill.style.width = `${String(t.progress)}%`;
      bar.append(fill);
      if ((t.days / span) * width > 60) {
        const label = document.createElement('span');
        label.textContent = `${String(t.progress)}%`;
        bar.append(label);
      }
    }
    bar.addEventListener('click', () => choose(t.id));
    parts.push(bar);
  }

  const arrows = svg('svg', { class: 'arrows', width, height, 'aria-hidden': 'true' });
  const defs = svg('defs', {});
  for (const [id, color] of [
    ['arrow', '#1a1c1f'],
    ['arrow-bad', '#912018'],
  ]) {
    const marker = svg('marker', {
      id,
      viewBox: '0 0 6 6',
      refX: 5,
      refY: 3,
      markerWidth: 6,
      markerHeight: 6,
      orient: 'auto',
    });
    marker.append(svg('path', { d: 'M0,0 L6,3 L0,6 z', fill: color }));
    defs.append(marker);
  }
  arrows.append(defs);
  let conflicts = 0;
  for (const t of sorted) {
    const dep = byId(t.dep);
    if (!dep) continue;
    const xe = (dep.ms ? (between(from, parseDay(dep.start)) + 0.5) / span : x(endOf(dep))) * width;
    const xs =
      (t.ms ? (between(from, parseDay(t.start)) + 0.5) / span : x(parseDay(t.start))) * width;
    const y1 = HEAD + rowOf.get(dep.id) * ROW + ROW / 2;
    const y2 = HEAD + rowOf.get(t.id) * ROW + ROW / 2;
    const bad = parseDay(t.start) < endOf(dep);
    if (bad) conflicts += 1;
    // Down from under the end of the earlier bar, then across into the start of this one.
    const x0 = dep.ms ? xe : Math.max(xe - 5, xe - (dep.days / span) * width + 2);
    const x1 = t.ms ? xs - 7 : xs - 1;
    const d = `M${x0.toFixed(1)},${(y1 + (dep.ms ? 7 : 8)).toFixed(1)} V${y2.toFixed(1)} H${x1.toFixed(1)}`;
    arrows.append(
      svg('path', {
        d,
        class: bad ? 'link bad' : 'link',
        'marker-end': `url(#${bad ? 'arrow-bad' : 'arrow'})`,
      }),
    );
  }
  parts.push(/** @type {any} */ (arrows));
  lanes.style.height = `${String(height)}px`;
  names.style.height = `${String(height)}px`;
  lanes.replaceChildren(...parts);

  const total = tasks.filter((t) => !t.ms).reduce((s, t) => s + t.days, 0);
  const done = tasks.filter((t) => !t.ms).reduce((s, t) => s + (t.days * t.progress) / 100, 0);
  const bits = [];
  if (total > 0) bits.push(`${String(Math.round((done / total) * 100))}% done`);
  if (late > 0) bits.push(`${String(late)} late`);
  if (conflicts > 0) bits.push(`${String(conflicts)} out of order`);
  $('summary').textContent = bits.join(' · ');
  $('empty').hidden = tasks.length > 0;
  $('add-task').toggleAttribute('disabled', tasks.length >= MAX_TASKS);
  $('add-ms').toggleAttribute('disabled', tasks.length >= MAX_TASKS);
  if (focusId) $(focusId)?.focus();
}

function fillEditor() {
  const t = byId(chosen);
  editor.hidden = !t;
  armed = false;
  delButton.textContent = 'Delete';
  if (!t) return;
  f.name.value = t.name;
  f.start.value = t.start;
  f.days.value = String(t.days);
  f.progress.value = String(t.progress);
  $('e-progress-out').textContent = `${String(t.progress)}%`;
  f.ms.checked = t.ms;
  $('e-days-label').hidden = t.ms;
  const blocked = dependents(t.id);
  const none = document.createElement('option');
  none.value = '0';
  none.textContent = 'Nothing';
  f.dep.replaceChildren(
    none,
    ...tasks
      .filter((o) => !blocked.has(o.id))
      .map((o) => {
        const opt = document.createElement('option');
        opt.value = String(o.id);
        opt.textContent = o.name;
        return opt;
      }),
  );
  f.dep.value = String(t.dep);
}

function choose(id, focusId) {
  chosen = id;
  fillEditor();
  render(focusId ?? (id ? `n${String(id)}` : undefined));
}

// Every editor field applies at once; date changes move dependent tasks along.
function edit(apply, focusId) {
  const t = byId(chosen);
  if (!t) return;
  apply(t);
  let moved = 0;
  if (autoShift) moved = reschedule();
  note.textContent = moved ? `Moved ${String(moved)} waiting task${moved === 1 ? '' : 's'}` : '';
  save();
  render();
  if (focusId) $(focusId)?.focus();
}

f.name.addEventListener('input', () =>
  edit((t) => {
    t.name = f.name.value.trim().slice(0, 60) || 'Untitled';
  }),
);
f.start.addEventListener('change', () => {
  if (DATE.test(f.start.value)) edit((t) => (t.start = f.start.value));
});
f.days.addEventListener('change', () =>
  edit((t) => (t.days = clampInt(f.days.value, 1, 365, t.days))),
);
f.progress.addEventListener('input', () => {
  $('e-progress-out').textContent = `${f.progress.value}%`;
  edit((t) => (t.progress = clampInt(f.progress.value, 0, 100, 0)));
});
f.dep.addEventListener('change', () => edit((t) => (t.dep = Number(f.dep.value) || 0)));
f.ms.addEventListener('change', () => {
  edit((t) => (t.ms = f.ms.checked));
  $('e-days-label').hidden = f.ms.checked;
});
editor.addEventListener('submit', (e) => e.preventDefault());

// Deleting asks once more in the pane; tasks that waited for it no longer wait.
delButton.addEventListener('click', () => {
  if (!armed) {
    armed = true;
    delButton.textContent = 'Really delete?';
    return;
  }
  for (const t of tasks) if (t.dep === chosen) t.dep = 0;
  tasks = tasks.filter((t) => t.id !== chosen);
  save();
  choose(0);
});
$('e-close').addEventListener('click', () => choose(0, 'add-task'));

function addTask(ms) {
  if (tasks.length >= MAX_TASKS) return;
  const last = byId(chosen) ?? tasks[tasks.length - 1];
  const start = last ? endOf(last) : today();
  const t = {
    id: nextId++,
    name: ms ? 'New milestone' : 'New task',
    start: dayKey(start),
    days: ms ? 1 : 5,
    progress: 0,
    dep: last ? last.id : 0,
    ms,
  };
  tasks.push(t);
  save();
  choose(t.id, 'e-name');
  f.name.select();
}
$('add-task').addEventListener('click', () => addTask(false));
$('add-ms').addEventListener('click', () => addTask(true));

for (const b of document.querySelectorAll('[data-zoom]'))
  b.addEventListener('click', () => {
    zoom = b.getAttribute('data-zoom');
    offset = 0;
    render();
  });
$('prev').addEventListener('click', () => {
  offset -= 1;
  render();
});
$('next').addEventListener('click', () => {
  offset += 1;
  render();
});
$('today').addEventListener('click', () => {
  offset = 0;
  render();
});

dash.onProps((props) => {
  zoom = ZOOMS.includes(String(props.zoom)) ? String(props.zoom) : 'Weeks';
  autoShift = props.autoShift !== false;
  render();
});
dash.onResize(() => render());
render();
