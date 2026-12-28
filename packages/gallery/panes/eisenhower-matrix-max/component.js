// An Eisenhower matrix kept in dash.storage: tasks with due dates in four boxes, moved by drag
// and drop, the toolbar or keys 1-4, a done list with undo, and eight weeks of history.
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const grid = $('grid');
const input = /** @type {HTMLInputElement} */ ($('text'));
const boxSelect = /** @type {HTMLSelectElement} */ ($('box'));
const dueInput = /** @type {HTMLInputElement} */ ($('due'));
const removeButton = $('remove');
const BOXES = [
  { name: 'Do first', hint: 'Urgent and important' },
  { name: 'Schedule', hint: 'Important, not urgent' },
  { name: 'Delegate', hint: 'Urgent, not important' },
  { name: 'Drop', hint: 'Neither urgent nor important' },
];
const COLORS = ['#c9f24d', '#cfe0ff', '#f3e2bb', '#dfe2e6'];
const MAX_TASKS = 150;
const KEEP_DONE = 400;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const daysBetween = (a, b) => Math.round((fromKey(b).getTime() - fromKey(a).getTime()) / 864e5);
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const today = () => dayKey(new Date());

function cleanTask(t, i) {
  return {
    id: Number.isFinite(t.id) ? t.id : i + 1,
    text: t.text.slice(0, 80),
    q: Number.isInteger(t.q) && t.q >= 0 && t.q < 4 ? t.q : 0,
    created: typeof t.created === 'string' && DATE.test(t.created) ? t.created : today(),
    due: typeof t.due === 'string' && DATE.test(t.due) ? t.due : '',
    done: typeof t.done === 'string' && DATE.test(t.done) ? t.done : '',
  };
}

const cleanList = (value, max) =>
  (Array.isArray(value) ? value : [])
    .filter((t) => t && typeof t.text === 'string')
    .map(cleanTask)
    .slice(-max);

let tasks = [];
let done = [];
try {
  tasks = cleanList(await dash.storage.get('tasks'), MAX_TASKS);
  done = cleanList(await dash.storage.get('done'), KEEP_DONE).filter((t) => t.done !== '');
} catch (err) {
  dash.log('could not read the tasks:', err.code ?? err);
}
let picked = null; // id of the chosen task
let armed = false; // delete waits for a second press
let view = 'matrix';
let dragging = null;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    done = done.slice(-KEEP_DONE);
    Promise.all([dash.storage.set('tasks', tasks), dash.storage.set('done', done)]).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

function dueText(due) {
  if (!due) return null;
  const n = daysBetween(today(), due);
  if (n < 0) return { text: `${String(-n)} d late`, late: true };
  if (n === 0) return { text: 'Today', late: true };
  if (n === 1) return { text: 'Tomorrow', late: false };
  return { text: n < 7 ? `In ${String(n)} d` : fmtShort.format(fromKey(due)), late: false };
}

function move(task, q) {
  if (q === task.q) return;
  task.q = q;
  save();
  render(task.id);
}

function finish(task) {
  tasks = tasks.filter((t) => t !== task);
  done.push({ ...task, done: today() });
  if (picked === task.id) picked = null;
  save();
  render();
}

function card(task) {
  const li = document.createElement('li');
  li.className = 'card';
  li.tabIndex = 0;
  li.draggable = true;
  li.dataset.id = String(task.id);
  li.classList.toggle('picked', picked === task.id);
  const due = dueText(task.due);
  li.setAttribute(
    'aria-label',
    `${task.text}${due ? `, due ${due.text}` : ''}. Press 1 to 4 to move, Enter to choose.`,
  );
  const tick = document.createElement('button');
  tick.type = 'button';
  tick.className = 'tick';
  tick.setAttribute('aria-label', `Mark ${task.text} done`);
  tick.addEventListener('click', (e) => {
    e.stopPropagation();
    finish(task);
  });
  const text = document.createElement('span');
  text.className = 'text';
  text.textContent = task.text;
  const meta = document.createElement('span');
  meta.className = 'meta';
  if (due) {
    meta.textContent = due.text;
    meta.classList.toggle('late', due.late);
  } else {
    const age = daysBetween(task.created, today());
    meta.textContent = age > 0 ? `${String(age)} d old` : 'new';
  }
  li.append(tick, text, meta);
  li.addEventListener('click', () => {
    picked = picked === task.id ? null : task.id;
    armed = false;
    render(task.id);
  });
  li.addEventListener('keydown', (e) => {
    if (/^[1-4]$/u.test(e.key)) {
      e.preventDefault();
      move(task, Number(e.key) - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      li.click();
    }
  });
  li.addEventListener('dragstart', (e) => {
    dragging = task;
    li.classList.add('dragging');
    e.dataTransfer?.setData('text/plain', task.text);
  });
  li.addEventListener('dragend', () => {
    dragging = null;
    li.classList.remove('dragging');
  });
  return li;
}

function renderMatrix(focusId) {
  grid.replaceChildren(
    ...BOXES.map((b, q) => {
      const section = document.createElement('section');
      section.className = `box b${String(q)}`;
      section.setAttribute('aria-label', `${b.name}: ${b.hint}`);
      const mine = tasks.filter((t) => t.q === q);
      // Due tasks first, soonest first; then oldest first.
      mine.sort(
        (a, c) =>
          (a.due || '9999').localeCompare(c.due || '9999') || a.created.localeCompare(c.created),
      );
      const h = document.createElement('h2');
      h.className = `q${String(q)}`;
      const name = document.createElement('span');
      name.textContent = `${String(q + 1)} · ${b.name}`;
      name.title = b.hint;
      const count = document.createElement('span');
      count.textContent = String(mine.length);
      h.append(name, count);
      const ul = document.createElement('ul');
      ul.append(...mine.map(card));
      if (mine.length === 0) {
        const none = document.createElement('li');
        none.className = 'none';
        none.textContent = b.hint;
        ul.append(none);
      }
      section.append(h, ul);
      section.addEventListener('dragover', (e) => {
        if (!dragging) return;
        e.preventDefault();
        section.classList.add('over');
      });
      section.addEventListener('dragleave', () => section.classList.remove('over'));
      section.addEventListener('drop', (e) => {
        e.preventDefault();
        section.classList.remove('over');
        if (dragging) move(dragging, q);
      });
      return section;
    }),
  );
  if (focusId !== undefined)
    /** @type {HTMLElement | null} */ (
      grid.querySelector(`[data-id="${String(focusId)}"]`)
    )?.focus();

  const task = tasks.find((t) => t.id === picked);
  $('bar').hidden = !task;
  if (task) {
    $('bar-text').textContent = task.text;
    $('moves').replaceChildren(
      ...BOXES.map((b, q) => {
        const m = document.createElement('button');
        m.type = 'button';
        m.textContent = b.name;
        m.style.background = COLORS[q];
        m.disabled = task.q === q;
        m.setAttribute('aria-label', `Move to ${b.name}`);
        m.addEventListener('click', () => move(task, q));
        return m;
      }),
    );
    removeButton.textContent = armed ? 'Delete?' : 'Delete';
    removeButton.className = armed ? 'confirm' : 'danger';
  }
}

function renderDone() {
  const list = [...done].reverse();
  $('done-empty').hidden = list.length > 0;
  const nodes = [];
  let last = '';
  for (const t of list.slice(0, 150)) {
    if (t.done !== last) {
      last = t.done;
      const head = document.createElement('li');
      head.className = 'day';
      head.textContent = t.done === today() ? 'Today' : fmtDay.format(fromKey(t.done));
      nodes.push(head);
    }
    const li = document.createElement('li');
    li.className = 'row';
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.background = COLORS[t.q];
    chip.textContent = BOXES[t.q].name;
    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = t.text;
    text.title = t.text;
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.textContent = 'Undo';
    undo.setAttribute('aria-label', `Put ${t.text} back`);
    undo.addEventListener('click', () => {
      if (tasks.length >= MAX_TASKS) return;
      done = done.filter((x) => x !== t);
      tasks.push({ ...t, done: '' });
      save();
      render();
    });
    li.append(chip, text, undo);
    nodes.push(li);
  }
  $('done-list').replaceChildren(...nodes);
}

// Drawn last, in the chart's own pixels, so the labels keep their size.
function drawChart(counts, weeks) {
  // Draw in the chart's own pixels so the labels keep their size.
  const svg = $('chart');
  const box = svg.parentElement.getBoundingClientRect();
  const W = box.width > 100 ? Math.round(box.width) : 320;
  const H = box.height > 60 ? Math.round(box.height) : 120;
  const base = H - 16;
  const top = Math.max(4, ...counts.map((c) => c[0] + c[1] + c[2] + c[3]));
  const slot = W / 8;
  svg.setAttribute('viewBox', `0 0 ${String(W)} ${String(H)}`);
  const nodes = [];
  counts.forEach((c, i) => {
    let y = base;
    c.forEach((n, q) => {
      if (n === 0) return;
      const h = (n / top) * (base - 6);
      const r = document.createElementNS(SVG, 'rect');
      const w = Math.min(slot * 0.6, 48);
      r.setAttribute('x', String(i * slot + (slot - w) / 2));
      r.setAttribute('y', String(y - h));
      r.setAttribute('width', String(w));
      r.setAttribute('height', String(h));
      r.setAttribute('fill', COLORS[q]);
      r.setAttribute('stroke', '#1a1c1f');
      r.setAttribute('stroke-width', '0.6');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `Week of ${fmtShort.format(fromKey(weeks[i]))}: ${BOXES[q].name} ${String(n)}`;
      r.append(tip);
      nodes.push(r);
      y -= h;
    });
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * slot + slot / 2));
    t.setAttribute('y', String(H - 3));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = i === 7 ? 'This wk' : fmtShort.format(fromKey(weeks[i]));
    nodes.push(t);
  });
  const axis = document.createElementNS(SVG, 'line');
  axis.setAttribute('class', 'axis-line');
  axis.setAttribute('x1', '0');
  axis.setAttribute('x2', String(W));
  axis.setAttribute('y1', String(base));
  axis.setAttribute('y2', String(base));
  nodes.push(axis);
  svg.replaceChildren(...nodes);
  const total = counts.reduce((a, c) => a + c[0] + c[1] + c[2] + c[3], 0);
  svg.setAttribute(
    'aria-label',
    `Tasks done per week by box, ${String(total)} in the last eight weeks`,
  );
}

function renderHistory() {
  const now = new Date();
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_, i) => dayKey(addDays(monday, (i - 7) * 7)));
  const counts = weeks.map(() => [0, 0, 0, 0]);
  for (const t of done) {
    const w = Math.floor(daysBetween(weeks[0], t.done) / 7);
    if (w >= 0 && w < 8) counts[w][t.q] += 1;
  }
  $('legend').replaceChildren(
    ...BOXES.map((b, q) => {
      const li = document.createElement('li');
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = COLORS[q];
      const label = document.createElement('span');
      label.textContent = `${b.name} ${String(counts.reduce((a, c) => a + c[q], 0))}`;
      li.append(sw, label);
      return li;
    }),
  );
  const sums = [0, 1, 2, 3].map((q) => counts.reduce((a, c) => a + c[q], 0));
  const planned = sums[0] + sums[1] > 0 ? Math.round((sums[1] / (sums[0] + sums[1])) * 100) : null;
  const recent = done.filter((t) => daysBetween(t.done, today()) < 56);
  const avg =
    recent.length > 0
      ? recent.reduce((a, t) => a + Math.max(0, daysBetween(t.created, t.done)), 0) / recent.length
      : null;
  const facts = [
    ['Done this week', String(counts[7].reduce((a, b) => a + b, 0))],
    ['Planned ahead', planned === null ? '–' : `${String(planned)}%`],
    ['Days to finish', avg === null ? '–' : avg.toFixed(1)],
    ['Late now', String(tasks.filter((t) => t.due && t.due < today()).length)],
  ];
  $('facts').replaceChildren(
    ...facts.map(([k, v]) => {
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      div.append(dt, dd);
      return div;
    }),
  );
  $('facts').firstElementChild?.nextElementSibling?.setAttribute(
    'title',
    'Of the important tasks finished, the share that came from Schedule rather than Do first',
  );
  drawChart(counts, weeks);
}

function render(focusId) {
  const late = tasks.filter((t) => t.due && t.due < today()).length;
  $('score').textContent =
    `${String(tasks.length)} open${late > 0 ? ` · ${String(late)} late` : ''} · ${String(done.filter((t) => t.done === today()).length)} done today`;
  for (const b of document.querySelectorAll('.tabs button')) {
    const v = b.getAttribute('data-view');
    b.setAttribute('aria-pressed', String(v === view));
    if (v === 'done') b.textContent = `Done (${String(done.length)})`;
  }
  $('matrix').hidden = view !== 'matrix';
  $('done').hidden = view !== 'done';
  $('history').hidden = view !== 'history';
  if (view === 'matrix') renderMatrix(focusId);
  else if (view === 'done') renderDone();
  else renderHistory();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view');
    render();
  });

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (text === '' || tasks.length >= MAX_TASKS) return;
  tasks.push({
    id: Date.now(),
    text: text.slice(0, 80),
    q: Number(boxSelect.value) || 0,
    created: today(),
    due: DATE.test(dueInput.value) ? dueInput.value : '',
    done: '',
  });
  input.value = '';
  dueInput.value = '';
  save();
  render();
  input.focus();
});

$('finish').addEventListener('click', () => {
  const task = tasks.find((t) => t.id === picked);
  if (task) finish(task);
});

removeButton.addEventListener('click', () => {
  if (!armed) {
    armed = true;
    render();
    return;
  }
  armed = false;
  tasks = tasks.filter((t) => t.id !== picked);
  picked = null;
  save();
  render();
});

$('close').addEventListener('click', () => {
  picked = null;
  armed = false;
  render();
});

// Late and due labels change at midnight.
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

dash.onResize(() => {
  if (view === 'history') renderHistory();
});
render();
atMidnight();
