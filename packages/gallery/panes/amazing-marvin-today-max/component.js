// Your Amazing Marvin day every 10 minutes: today's tasks grouped by project or category, overdue
// tasks, a progress bar of estimated time done, a Done button per task and a form to add a task.
const API = 'https://serv.amazingmarvin.com/api';
const AUTH = { 'x-api-token': '{{secrets.MARVIN_TOKEN}}' };
const list = document.getElementById('list');
const progress = document.getElementById('progress');
const bar = document.getElementById('bar');
const message = document.getElementById('message');
const form = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const titleBox = /** @type {HTMLInputElement} */ (document.getElementById('task'));
const estimateBox = /** @type {HTMLSelectElement} */ (document.getElementById('estimate'));
const addButton = /** @type {HTMLButtonElement} */ (form.querySelector('button'));

let names = null;
let todayTasks = [];
let overdue = [];

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Marvin answered ${err.status}; check the API token.`;
  if (err?.status) return `Marvin answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Marvin API token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Marvin did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Marvin (${code}).`
    : 'Marvin sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('marvin'), { status: res.status });
  const text = await res.text();
  try {
    return /** @type {any} */ (JSON.parse(text));
  } catch {
    return null;
  }
}

const post = (path, payload) =>
  call(path, {
    method: 'POST',
    headers: { ...AUTH, 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, timeZoneOffset: -new Date().getTimezoneOffset() }),
  });

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function duration(ms) {
  const min = Math.round(Number(ms) / 60000);
  if (!Number.isFinite(min) || min <= 0) return '';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60 ? ` ${pad(min % 60)}m` : ''}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const isTask = (t) => t && t.db !== 'Categories' && t.type !== 'project';

async function markDone(task, button) {
  button.disabled = true;
  try {
    await post('/markDone', { itemId: task._id });
    task.done = true;
    overdue = overdue.filter((t) => t._id !== task._id);
    say(`Done: ${task.title ?? ''}`);
  } catch (err) {
    say(problem(err));
  }
  render();
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function row(t) {
  const li = el('li', t.done ? 'done' : '');
  const side = el('span', 'side', t.done ? 'Done' : duration(t.timeEstimate));
  if (!t.done) {
    const btn = /** @type {HTMLButtonElement} */ (el('button', '', '✓'));
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mark ${t.title ?? 'task'} done`);
    btn.addEventListener('click', () => void markDone(t, btn));
    side.append(btn);
  }
  const meta = el('span', 'meta');
  const day = today();
  if (typeof t.dueDate === 'string' && t.dueDate) {
    const late = t.dueDate < day && !t.done;
    meta.append(
      el(
        'span',
        late ? 'chip hot' : 'chip',
        t.dueDate === day
          ? 'Due today'
          : `Due ${new Date(`${t.dueDate}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
      ),
    );
  }
  if (Number(t.isFrogged) > 0) meta.append(el('span', 'chip lime', 'Eat the frog'));
  if (Number(t.duration) > 0) meta.append(el('span', 'chip', `${duration(t.duration)} tracked`));
  li.append(
    priv(el('span', 'name', `${Number(t.isStarred) > 0 ? '★ ' : ''}${t.title || 'Untitled'}`)),
  );
  li.append(side, meta);
  return li;
}

function render() {
  const tasks = todayTasks.filter(isTask);
  const done = tasks.filter((t) => t.done);
  const plan = tasks.reduce((a, t) => a + (Number(t.timeEstimate) || 0), 0);
  const planDone = done.reduce((a, t) => a + (Number(t.timeEstimate) || 0), 0);
  progress.textContent = `${done.length} of ${tasks.length} done${plan > 0 ? ` · ${duration(planDone) || '0m'} of ${duration(plan)} planned` : ''}`;
  bar.style.width = `${tasks.length ? ((plan > 0 ? planDone / plan : done.length / tasks.length) * 100).toFixed(1) : 0}%`;
  const groups = new Map();
  const sorted = [...tasks].sort(
    (a, b) =>
      Number(!!a.done) - Number(!!b.done) ||
      (Number(b.isStarred) || 0) - (Number(a.isStarred) || 0) ||
      (Number(a.rank) || 0) - (Number(b.rank) || 0),
  );
  const known = new Map(names ?? []);
  for (const item of todayTasks)
    if (!isTask(item) && item._id) known.set(item._id, String(item.title || 'Project'));
  for (const t of sorted) {
    const name =
      known.get(t.parentId) ?? (!t.parentId || t.parentId === 'unassigned' ? 'Inbox' : 'Other');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(t);
  }
  const parts = [];
  const late = overdue.filter((t) => isTask(t) && !t.done && !tasks.some((x) => x._id === t._id));
  if (late.length > 0) {
    parts.push(el('h3', 'late', `Overdue · ${late.length}`));
    const ol = el('ol');
    ol.append(...late.map(row));
    parts.push(ol);
  }
  for (const [name, items] of groups) {
    const left = items
      .filter((t) => !t.done)
      .reduce((a, t) => a + (Number(t.timeEstimate) || 0), 0);
    parts.push(priv(el('h3', '', duration(left) ? `${name} · ${duration(left)} left` : name)));
    const ol = el('ol');
    ol.append(...items.map(row));
    parts.push(ol);
  }
  if (parts.length === 0)
    parts.push(el('p', 'empty', 'Nothing planned for today. Add a task below.'));
  list.replaceChildren(...parts);
}

async function load() {
  const day = today();
  try {
    if (!names) {
      const cats = await call('/categories');
      names = new Map(
        (Array.isArray(cats) ? cats : []).map((c) => [c._id, String(c.title || 'Project')]),
      );
    }
    const items = await call(`/todayItems?date=${day}`);
    todayTasks = Array.isArray(items) ? items : [];
    const due = await call(`/dueItems?by=${day}`);
    overdue = (Array.isArray(due) ? due : []).filter(
      (t) => typeof t.dueDate === 'string' && t.dueDate < day,
    );
    say('');
    render();
  } catch (err) {
    dash.log('Marvin call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = titleBox.value.trim();
  if (!title) return;
  addButton.disabled = true;
  try {
    const payload = { title, day: today(), done: false };
    const minutes = Number(estimateBox.value);
    if (minutes > 0) payload.timeEstimate = minutes * 60000;
    const made = await post('/addTask', payload);
    todayTasks.push(made && made._id ? made : { ...payload, _id: `new-${Date.now()}` });
    titleBox.value = '';
    say(`Added: ${title}`);
    render();
  } catch (err) {
    say(problem(err));
  }
  addButton.disabled = false;
});

dash.refresh(600, load);
dash.onProps(load);
