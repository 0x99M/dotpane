// Your Motion tasks every 10 minutes as a day-by-day agenda of Motion's schedule, a per-project view
// of open and at-risk work, and a Done button that moves a task to its workspace's resolved status.
const API = 'https://api.usemotion.com/v1';
const AUTH = { 'x-api-key': '{{secrets.MOTION_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'agenda';
let tasks = [];
let armed = '';

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Motion answered ${err.status}; check the API key.`;
  if (err?.status === 429) return 'Motion is limiting calls; trying again soon.';
  if (err?.status) return `Motion answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Motion API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Motion did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Motion (${code}).`
    : 'Motion sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('motion'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function me() {
  const stored = await dash.storage.get('me');
  if (typeof stored === 'string') return stored;
  const user = await call('/users/me');
  if (typeof user?.id !== 'string') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set('me', user.id);
  return user.id;
}

const time = (v) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : Infinity;
};
const atRisk = (t) => time(t.dueDate) < Date.now() || !!t.schedulingIssue;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

async function complete(task) {
  const resolved = (task.workspace?.statuses ?? []).find((s) => s.isResolvedStatus);
  if (!resolved) {
    armed = '';
    say('This workspace has no done status to move the task to.');
    return render();
  }
  try {
    await call(`/tasks/${encodeURIComponent(task.id)}`, {
      method: 'PATCH',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: task.name,
        workspaceId: task.workspace?.id,
        status: resolved.name,
      }),
    });
    tasks = tasks.filter((t) => t.id !== task.id);
    say(`Done: ${task.name ?? ''}`);
  } catch (err) {
    say(problem(err));
  }
  armed = '';
  render();
}

function row(t) {
  const li = el('li');
  const start = time(t.scheduledStart);
  const side = el('span', 'side');
  side.append(
    el(
      'span',
      atRisk(t) ? 'late' : '',
      Number.isFinite(start)
        ? `${new Date(start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${Number(t.duration) > 0 ? ` · ${t.duration}m` : ''}`
        : 'Not scheduled',
    ),
  );
  const done = el('button', armed === t.id ? 'primary' : '', armed === t.id ? 'Sure?' : 'Done');
  done.setAttribute('type', 'button');
  done.setAttribute('aria-label', `Mark ${t.name ?? 'task'} done`);
  done.addEventListener('click', () => {
    if (armed === t.id) return void complete(t);
    armed = t.id;
    render();
  });
  side.append(done);
  const meta = el('span', 'meta');
  if (t.priority === 'ASAP' || t.priority === 'HIGH')
    meta.append(el('span', 'chip hot', t.priority === 'ASAP' ? 'ASAP' : 'High'));
  if (t.project?.name) meta.append(el('span', 'chip', t.project.name));
  const due = time(t.dueDate);
  if (Number.isFinite(due))
    meta.append(
      el(
        'span',
        due < Date.now() ? 'chip hot' : 'chip',
        `${t.deadlineType === 'HARD' ? 'Deadline' : 'Due'} ${new Date(due).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
      ),
    );
  if (t.schedulingIssue) meta.append(el('span', 'chip hot', 'Cannot fit before due'));
  li.append(el('span', 'name', t.name || 'Untitled task'), side, meta);
  return li;
}

function agenda() {
  if (tasks.length === 0) return [el('p', 'empty', 'Nothing open is assigned to you.')];
  const groups = new Map();
  for (const t of tasks) {
    const start = time(t.scheduledStart);
    const label = Number.isFinite(start)
      ? new Date(start).toDateString() === new Date().toDateString()
        ? 'Today'
        : new Date(start).toLocaleDateString([], {
            weekday: 'long',
            day: 'numeric',
            month: 'short',
          })
      : 'Not scheduled';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(t);
  }
  const out = [];
  for (const [label, list] of groups) {
    const minutes = list.reduce((a, t) => a + (Number(t.duration) || 0), 0);
    out.push(el('h3', '', minutes > 0 ? `${label} · ${Math.round(minutes / 6) / 10}h` : label));
    const ol = el('ol');
    ol.append(...list.map(row));
    out.push(ol);
  }
  return out;
}

function projectsView() {
  const groups = new Map();
  for (const t of tasks) {
    const key = t.project?.id ?? '-';
    if (!groups.has(key))
      groups.set(key, { name: t.project?.name ?? 'No project', open: 0, risk: 0, minutes: 0 });
    const g = groups.get(key);
    g.open += 1;
    if (atRisk(t)) g.risk += 1;
    g.minutes += Number(t.duration) || 0;
  }
  const rows = [...groups.values()].sort((a, b) => b.minutes - a.minutes || b.open - a.open);
  if (rows.length === 0) return [el('p', 'empty', 'No open tasks to group.')];
  const most = Math.max(1, ...rows.map((r) => r.minutes));
  const width = 320;
  const rowH = 38;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${rows.length * rowH}`,
    role: 'img',
    'aria-label': `Work by project: ${rows.map((r) => `${r.name}, ${r.open} open, ${r.minutes} minutes planned, ${r.risk} at risk`).join('; ')}`,
  });
  rows.forEach((r, i) => {
    const y = i * rowH;
    chart.append(svg('text', { x: 0, y: y + 13, class: 'label' }, r.name));
    chart.append(
      svg(
        'text',
        { x: width, y: y + 13, class: 'note', 'text-anchor': 'end' },
        `${r.open} open · ${Math.round(r.minutes / 6) / 10}h${r.risk ? ` · ${r.risk} at risk` : ''}`,
      ),
    );
    chart.append(svg('rect', { x: 0, y: y + 19, width, height: 10, rx: 2, class: 'track' }));
    chart.append(
      svg('rect', {
        x: 0,
        y: y + 19,
        width: Math.max(2, (r.minutes / most) * width),
        height: 10,
        rx: 2,
        class: r.risk ? 'ink' : 'lime',
      }),
    );
  });
  const legend = el('div', 'legend');
  const ok = el('span', '', 'Planned hours');
  ok.style.setProperty('--key', '#c9f24d');
  legend.append(ok, el('span', '', 'Has tasks at risk'));
  return [chart, legend];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const risk = tasks.filter(atRisk).length;
  summary.textContent = `${tasks.length} open${risk ? ` · ${risk} at risk` : ''}`;
  body.replaceChildren(...(view === 'projects' ? projectsView() : agenda()));
}

async function load() {
  try {
    const id = await me();
    const data = await call(`/tasks?assigneeId=${encodeURIComponent(id)}`);
    tasks = (data.tasks ?? [])
      .filter((t) => !t.completed && !t.status?.isResolvedStatus)
      .sort(
        (a, b) =>
          time(a.scheduledStart) - time(b.scheduledStart) || time(a.dueDate) - time(b.dueDate),
      );
    say('');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove('me');
    dash.log('Motion call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'agenda';
    armed = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
