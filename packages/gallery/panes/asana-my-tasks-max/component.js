// Your incomplete Asana tasks every 5 minutes: by My Tasks section, or as a chart of what is due
// each day this week. The round button completes a task in Asana.
const API = 'https://app.asana.com/api/1.0';
const AUTH = {
  authorization: 'Bearer {{secrets.ASANA_TOKEN}}',
  accept: 'application/json',
};
const SVG = 'http://www.w3.org/2000/svg';
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'sections';
let tasks = [];

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

const statusText = (status) =>
  status === 401 ? 'Asana answered 401; check the token.' : `Asana answered ${status}.`;

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Asana token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Asana did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Asana (${code}).`
    : 'Asana sent an answer the pane could not read.';
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('asana'), { status: res.status });
  return /** @type {any} */ (/** @type {any} */ (await res.json())).data;
}

const workspaceKey = () =>
  `workspace:${String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase()}`;

async function workspace() {
  const name = String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase();
  const stored = /** @type {any} */ (await dash.storage.get(workspaceKey()));
  if (typeof stored === 'string') return stored;
  const me = await call('/users/me?opt_fields=workspaces.name');
  const all = me?.workspaces ?? [];
  const found = all.find((w) => String(w.name).toLowerCase() === name) ?? all[0];
  if (!found) throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(workspaceKey(), found.gid);
  return found.gid;
}

function due(task) {
  if (typeof task.due_at === 'string') {
    const d = new Date(task.due_at);
    return {
      day: dayKey(d),
      time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  }
  return { day: typeof task.due_on === 'string' ? task.due_on : '', time: '' };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function row(task, today) {
  const li = el('li');
  const check = el('button', 'check', '✓');
  check.type = 'button';
  check.setAttribute('aria-label', `Complete “${task.name ?? ''}”`);
  check.addEventListener('click', () => void complete(task));
  const main = el('span', 'main');
  main.append(priv(el('span', 'name', task.name ?? '')));
  const projects = (task.projects ?? []).map((p) => p.name).filter(Boolean);
  if (projects.length > 0) main.append(priv(el('span', 'project', projects.join(' · '))));
  let text = '';
  let className = 'due';
  if (task.info.day === today) {
    text = task.info.time || 'Today';
    className = 'due today';
  } else if (task.info.day !== '') {
    text = new Date(`${task.info.day}T12:00:00`).toLocaleDateString([], {
      day: 'numeric',
      month: 'short',
    });
    if (task.info.day < today) className = 'due late';
  }
  li.append(check, main, el('span', className, text));
  return li;
}

const byDue = (a, b) => (a.info.day || '9999').localeCompare(b.info.day || '9999');

function sections(today) {
  const groups = new Map();
  for (const t of [...tasks].sort(byDue)) {
    const name = t.assignee_section?.name ?? 'Tasks';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(t);
  }
  const parts = [];
  for (const [name, list] of groups) {
    const h = el('h3');
    h.append(priv(el('span', '', name)), el('span', '', String(list.length)));
    const ol = el('ol');
    ol.append(...list.map((t) => row(t, today)));
    parts.push(h, ol);
  }
  return parts.length > 0 ? parts : [el('p', 'empty', 'No open tasks. Nice.')];
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Monday to Sunday of this week, with the overdue count as a first bar. */
function week(today) {
  const now = new Date();
  const monday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - ((now.getDay() + 6) % 7),
  );
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    return {
      key: dayKey(d),
      label: d.toLocaleDateString([], { weekday: 'short' }),
    };
  });
  const late = tasks.filter((t) => t.info.day !== '' && t.info.day < today);
  const bars = [
    { label: 'Late', count: late.length, className: 'bar late', past: false },
    ...days.map((d) => ({
      label: d.label,
      count: tasks.filter((t) => t.info.day === d.key && t.info.day >= today).length,
      className: d.key === today ? 'bar now' : 'bar',
      past: d.key < today,
    })),
  ];
  const most = Math.max(1, ...bars.map((b) => b.count));
  const width = 320;
  const height = 120;
  const slot = width / bars.length;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Tasks due this week: ${bars.map((b) => `${b.label} ${b.count}`).join(', ')}`,
  });
  bars.forEach((b, i) => {
    const h = (b.count / most) * (height - 40);
    const x = i * slot + slot * 0.2;
    if (b.count > 0)
      chart.append(
        svg('rect', {
          x,
          y: height - 20 - h,
          width: slot * 0.6,
          height: h,
          rx: 3,
          class: b.className,
        }),
      );
    chart.append(svg('text', { x: i * slot + slot / 2, y: height - 6, class: 'axis' }, b.label));
    if (b.count > 0 || !b.past)
      chart.append(
        svg(
          'text',
          { x: i * slot + slot / 2, y: height - 24 - h, class: 'value' },
          String(b.count),
        ),
      );
  });
  chart.append(
    svg('line', {
      x1: 0,
      x2: width,
      y1: height - 20,
      y2: height - 20,
      class: 'base',
    }),
  );
  const end = days[6].key;
  const list = tasks.filter((t) => t.info.day !== '' && t.info.day <= end).sort(byDue);
  const ol = el('ol');
  ol.append(...list.map((t) => row(t, today)));
  return [chart, list.length > 0 ? ol : el('p', 'empty', 'Nothing due this week.')];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const today = dayKey(new Date());
  const late = tasks.filter((t) => t.info.day !== '' && t.info.day < today).length;
  const todays = tasks.filter((t) => t.info.day === today).length;
  summary.textContent = `${tasks.length} open · ${todays} today${late > 0 ? ` · ${late} late` : ''}`;
  body.replaceChildren(...(view === 'week' ? week(today) : sections(today)));
}

async function load() {
  try {
    const gid = await workspace();
    const fields = 'name,due_on,due_at,projects.name,assignee_section.name';
    const data = await call(
      `/tasks?assignee=me&workspace=${gid}&completed_since=now&limit=100&opt_fields=${fields}`,
    );
    tasks = (data ?? []).map((t) => ({ ...t, info: due(t) }));
    say(tasks.length === 100 ? 'Showing your first 100 open tasks.' : '');
    render();
  } catch (err) {
    if (err?.status === 404 || err?.status === 400) await dash.storage.remove(workspaceKey());
    dash.log('Asana call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

async function complete(task) {
  tasks = tasks.filter((t) => t.gid !== task.gid);
  render();
  try {
    await call(`/tasks/${encodeURIComponent(task.gid)}`, {
      method: 'PUT',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ data: { completed: true } }),
    });
    say(`Completed: ${task.name ?? ''}`);
  } catch (err) {
    tasks.push(task);
    render();
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'sections';
    render();
  });

dash.refresh(300, load);
dash.onProps(load);
