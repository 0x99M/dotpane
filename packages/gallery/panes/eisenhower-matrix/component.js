// An Eisenhower matrix kept in dash.storage: tasks sorted by urgent and important into four
// boxes (do first, schedule, delegate, drop), ticked off as they are done.
const grid = document.getElementById('grid');
const input = /** @type {HTMLInputElement} */ (document.getElementById('text'));
const boxSelect = /** @type {HTMLSelectElement} */ (document.getElementById('box'));
const clear = document.getElementById('clear');
const BOXES = [
  { name: 'Do first', hint: 'Urgent and important' },
  { name: 'Schedule', hint: 'Important, not urgent' },
  { name: 'Delegate', hint: 'Urgent, not important' },
  { name: 'Drop', hint: 'Neither urgent nor important' },
];
const MAX_TASKS = 120;

function clean(value) {
  return (Array.isArray(value) ? value : [])
    .filter((t) => t && typeof t.text === 'string')
    .map((t, i) => ({
      id: Number.isFinite(t.id) ? t.id : i + 1,
      text: t.text.slice(0, 80),
      q: Number.isInteger(t.q) && t.q >= 0 && t.q < 4 ? t.q : 0,
      done: t.done === true,
    }))
    .slice(0, MAX_TASKS);
}

let tasks = [];
try {
  tasks = clean(await dash.storage.get('tasks'));
} catch (err) {
  dash.log('could not read the tasks:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('tasks', tasks).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function taskRow(task, focusId) {
  const li = document.createElement('li');
  li.classList.toggle('done', task.done);
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.id = `t${String(task.id)}`;
  box.checked = task.done;
  box.addEventListener('change', () => {
    task.done = box.checked;
    save();
    render(box.id);
  });
  const label = document.createElement('label');
  label.htmlFor = box.id;
  label.textContent = task.text;
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'del';
  del.textContent = '×';
  del.setAttribute('aria-label', `Delete ${task.text}`);
  del.addEventListener('click', () => {
    tasks = tasks.filter((t) => t !== task);
    save();
    render();
    input.focus();
  });
  li.append(box, label, del);
  return { li, focus: focusId === box.id ? box : null };
}

function render(focusId) {
  /** @type {HTMLElement | null} */
  let focus = null;
  grid.replaceChildren(
    ...BOXES.map((b, q) => {
      const section = document.createElement('section');
      section.className = `box q${String(q)}`;
      section.setAttribute('aria-label', `${b.name}: ${b.hint}`);
      const mine = tasks.filter((t) => t.q === q);
      const open = mine.filter((t) => !t.done).length;
      const h = document.createElement('h2');
      const name = document.createElement('span');
      name.textContent = b.name;
      name.title = b.hint;
      const count = document.createElement('span');
      count.textContent = String(open);
      count.setAttribute('aria-label', `${String(open)} open`);
      h.append(name, count);
      const ul = document.createElement('ul');
      for (const t of mine) {
        const row = taskRow(t, focusId);
        if (row.focus) focus = row.focus;
        ul.append(row.li);
      }
      if (mine.length === 0) {
        const none = document.createElement('li');
        none.className = 'none';
        none.textContent = b.hint;
        ul.append(none);
      }
      section.append(h, ul);
      return section;
    }),
  );
  const done = tasks.filter((t) => t.done).length;
  const open = tasks.length - done;
  document.getElementById('score').textContent =
    tasks.length === 0
      ? 'Add a task and choose its box.'
      : `${String(open)} open · ${String(done)} done`;
  clear.hidden = done === 0;
  focus?.focus();
}

document.getElementById('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (text === '' || tasks.length >= MAX_TASKS) return;
  tasks.push({
    id: Date.now(),
    text: text.slice(0, 80),
    q: Number(boxSelect.value) || 0,
    done: false,
  });
  input.value = '';
  save();
  render();
  input.focus();
});

clear.addEventListener('click', () => {
  tasks = tasks.filter((t) => !t.done);
  save();
  render();
  input.focus();
});

render();
