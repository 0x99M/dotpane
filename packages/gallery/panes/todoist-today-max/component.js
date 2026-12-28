// A Todoist planner: today, the next 7 days and a per-project count, refreshed every 5 minutes.
// Ticking a task closes it in Todoist and the form adds a new one, both through dash.fetch.
const API = 'https://api.todoist.com/api/v1';
const AUTH = { authorization: 'Bearer {{secrets.TODOIST_TOKEN}}' };
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const form = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const input = /** @type {HTMLInputElement} */ (document.getElementById('content'));
const projectSelect = /** @type {HTMLSelectElement} */ (document.getElementById('project'));
const prioritySelect = /** @type {HTMLSelectElement} */ (document.getElementById('priority'));
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

/** Todoist's named project colours. */
const COLORS = {
  berry_red: '#b8256f',
  red: '#db4035',
  orange: '#ff9933',
  yellow: '#fad000',
  olive_green: '#afb83b',
  lime_green: '#7ecc49',
  green: '#299438',
  mint_green: '#6accbc',
  teal: '#158fad',
  sky_blue: '#14aaf5',
  light_blue: '#96c3eb',
  blue: '#4073ff',
  grape: '#884dff',
  violet: '#af38eb',
  lavender: '#eb96eb',
  magenta: '#e05194',
  salmon: '#ff8d85',
  charcoal: '#808080',
  grey: '#b8b8b8',
  taupe: '#ccac93',
};

let view = 'today';
let tasks = [];
let projects = new Map();
let projectsAt = 0;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Todoist API token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Todoist did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Todoist (${code}).`
    : 'Todoist sent an answer the pane could not read.';
}

const statusText = (status) =>
  status === 401 || status === 403
    ? `Todoist answered ${status}; check the token.`
    : `Todoist answered ${status}.`;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function due(task) {
  const date = typeof task.due?.date === 'string' ? task.due.date : '';
  if (date === '') return { day: '9999-12-31', time: null };
  const time = date.length > 10 ? new Date(date) : null;
  return {
    day: time && !Number.isNaN(time.getTime()) ? dayKey(time) : date.slice(0, 10),
    time,
  };
}

function clock(info) {
  return info.time ? info.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function dayName(day, today) {
  if (day === today) return 'Today';
  const d = new Date(`${day}T12:00:00`);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (day === dayKey(tomorrow)) return 'Tomorrow';
  return d.toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function row(task, today, showDay) {
  const li = el('li', 'task');
  const check = el('button', `check p${task.priority ?? 1}`);
  check.type = 'button';
  check.setAttribute('aria-label', `Complete “${task.content ?? ''}”`);
  check.addEventListener('click', () => void complete(task));
  const main = el('span', 'main');
  main.append(priv(el('span', 'content', task.content ?? '')));
  const meta = priv(el('span', 'meta'));
  const project = projects.get(task.project_id);
  if (project) {
    const dot = el('span', 'dot');
    dot.style.background = COLORS[project.color] ?? '#808080';
    meta.append(dot, project.name ?? '');
  }
  if (Array.isArray(task.labels) && task.labels.length > 0)
    meta.append(`${project ? '  ' : ''}${task.labels.map((l) => `@${l}`).join(' ')}`);
  main.append(meta);
  const late = task.info.day < today;
  let when = clock(task.info);
  if (late)
    when = `Overdue · ${new Date(`${task.info.day}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
  else if (showDay && task.info.day !== today)
    when =
      `${new Date(`${task.info.day}T12:00:00`).toLocaleDateString([], { weekday: 'short' })} ${when}`.trim();
  li.append(check, main, el('span', late ? 'when late' : 'when', when));
  return li;
}

function sortTasks(list) {
  return [...list].sort(
    (a, b) =>
      a.info.day.localeCompare(b.info.day) ||
      (b.priority ?? 1) - (a.priority ?? 1) ||
      (a.info.time?.getTime() ?? Infinity) - (b.info.time?.getTime() ?? Infinity),
  );
}

function render() {
  const today = dayKey(new Date());
  const late = tasks.filter((t) => t.info.day < today);
  const todays = tasks.filter((t) => t.info.day <= today);
  summary.textContent = `${todays.length} today${late.length > 0 ? ` · ${late.length} overdue` : ''}`;
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));

  if (view === 'today') {
    const ol = el('ol');
    ol.append(...sortTasks(todays).map((t) => row(t, today, false)));
    body.replaceChildren(todays.length > 0 ? ol : el('p', 'empty', 'Nothing due today.'));
    return;
  }
  if (view === 'week') {
    const days = new Map();
    for (const t of sortTasks(
      tasks.filter((t) => t.info.day >= today && t.info.day !== '9999-12-31'),
    )) {
      if (!days.has(t.info.day)) days.set(t.info.day, []);
      days.get(t.info.day).push(t);
    }
    const parts = [];
    for (const [day, list] of days) {
      const ol = el('ol');
      ol.append(...list.map((t) => row(t, today, false)));
      parts.push(el('h3', '', `${dayName(day, today)} · ${list.length}`), ol);
    }
    body.replaceChildren(...(parts.length > 0 ? parts : [el('p', 'empty', 'A free week ahead.')]));
    return;
  }
  // Projects: overdue, today and later this week, per project, the busiest first.
  const counts = new Map();
  for (const t of tasks) {
    const c = counts.get(t.project_id) ?? { late: 0, today: 0, week: 0 };
    if (t.info.day < today) c.late += 1;
    else if (t.info.day === today) c.today += 1;
    else c.week += 1;
    counts.set(t.project_id, c);
  }
  const most = Math.max(1, ...[...counts.values()].map((c) => c.late + c.today + c.week));
  const ol = el('ol', 'projects');
  const sorted = [...counts].sort(
    (a, b) => b[1].late + b[1].today + b[1].week - (a[1].late + a[1].today + a[1].week),
  );
  for (const [id, c] of sorted) {
    const li = el('li');
    const name = priv(el('span', 'name'));
    const project = projects.get(id);
    const dot = el('span', 'dot');
    dot.style.background = COLORS[project?.color] ?? '#808080';
    name.append(dot, project?.name ?? 'Other project');
    const parts = [];
    if (c.late > 0) parts.push(`${c.late} overdue`);
    if (c.today > 0) parts.push(`${c.today} today`);
    if (c.week > 0) parts.push(`${c.week} this week`);
    const bar = el('span', 'bar');
    bar.setAttribute('aria-hidden', 'true');
    for (const [key, n] of [
      ['late', c.late],
      ['today', c.today],
      ['week', c.week],
    ]) {
      const part = el('span', `b-${key}`);
      part.style.width = `${(n / most) * 100}%`;
      bar.append(part);
    }
    li.append(name, el('span', 'when', parts.join(' · ')), bar);
    ol.append(li);
  }
  body.replaceChildren(sorted.length > 0 ? ol : el('p', 'empty', 'No tasks this week.'));
}

async function loadProjects() {
  if (Date.now() - projectsAt < 3600_000) return;
  const res = await dash.fetch(`${API}/projects?limit=200`, { headers: AUTH });
  if (!res.ok) return;
  const list = /** @type {any} */ (/** @type {any} */ (await res.json())).results ?? [];
  projects = new Map(list.map((p) => [p.id, p]));
  projectsAt = Date.now();
  const chosen = projectSelect.value;
  projectSelect.replaceChildren(
    ...list.map((p) => {
      const option = el('option', '', p.name ?? '');
      option.value = p.id;
      if (p.inbox_project) option.selected = chosen === '';
      return option;
    }),
  );
  if (chosen !== '') projectSelect.value = chosen;
}

async function load() {
  try {
    await loadProjects();
    const res = await dash.fetch(
      `${API}/tasks/filter?query=${encodeURIComponent('overdue | 7 days')}&limit=200`,
      { headers: AUTH },
    );
    if (!res.ok) return say(statusText(res.status));
    const results = /** @type {any} */ (/** @type {any} */ (await res.json())).results ?? [];
    tasks = results.filter((t) => !t.checked).map((t) => ({ ...t, info: due(t) }));
    say('');
    render();
  } catch (err) {
    dash.log('Todoist call failed:', err?.code ?? err);
    say(problem(err));
  }
}

async function complete(task) {
  tasks = tasks.filter((t) => t.id !== task.id);
  render();
  try {
    const res = await dash.fetch(`${API}/tasks/${encodeURIComponent(task.id)}/close`, {
      method: 'POST',
      headers: AUTH,
    });
    if (!res.ok) throw Object.assign(new Error('close failed'), { status: res.status });
    say(`Done: ${task.content ?? ''}`);
  } catch (err) {
    tasks.push(task);
    render();
    say(err?.status ? statusText(err.status) : problem(err));
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const content = input.value.trim();
  if (content === '') return;
  void (async () => {
    const task = {
      content,
      priority: Number(prioritySelect.value) || 1,
      due_string: String(dash.props.defaultDue ?? '').trim() || 'today',
    };
    if (projectSelect.value !== '') task.project_id = projectSelect.value;
    try {
      const res = await dash.fetch(`${API}/tasks`, {
        method: 'POST',
        headers: { ...AUTH, 'content-type': 'application/json' },
        body: JSON.stringify(task),
      });
      if (!res.ok) return say(statusText(res.status));
      input.value = '';
      say(`Added: ${content}`);
      await load();
    } catch (err) {
      say(problem(err));
    }
  })();
});

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'today';
    render();
  });

dash.refresh(300, load);
