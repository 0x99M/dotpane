// Your active Wrike tasks every 10 minutes, with the project each belongs to, a per-project
// breakdown (open, late, project status) and a Complete button that marks a task done in Wrike.
const HOSTS = ['www.wrike.com', 'app-eu.wrike.com', 'app-us2.wrike.com'];
const AUTH = { authorization: 'Bearer {{secrets.WRIKE_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'tasks';
let tasks = [];
let projects = new Map();
let armed = '';

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Wrike answered ${err.status}; check the token and data centre.`;
  if (err?.status) return `Wrike answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Wrike token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Wrike did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Wrike (${code}).`
    : 'Wrike sent an answer the pane could not read.';
}

const host = () => (HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0]);

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}/api/v4${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('wrike'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function me() {
  const key = `me:${host()}`;
  const stored = await dash.storage.get(key);
  if (typeof stored === 'string') return stored;
  const { data } = await call('/contacts?me=true');
  const id = data?.[0]?.id;
  if (typeof id !== 'string') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(key, id);
  return id;
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayOf = (value) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
const dueOf = (t) => dayOf(t.dates?.due) || '9999-12-31';

function dayText(day) {
  if (day === '' || day === '9999-12-31') return 'No due date';
  if (day === today()) return 'Today';
  return new Date(`${day}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });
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

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The first project among a task's parents and their ancestors. */
function projectOf(t) {
  for (const id of [...(t.parentIds ?? []), ...(t.superParentIds ?? [])])
    if (projects.has(id)) return { id, ...projects.get(id) };
  return { id: '-', title: 'Not in a project', status: '', endDate: '' };
}

async function complete(task) {
  try {
    await call(`/tasks/${encodeURIComponent(task.id)}?status=Completed`, { method: 'PUT' });
    tasks = tasks.filter((t) => t.id !== task.id);
    say(`Completed: ${task.title ?? ''}`);
  } catch (err) {
    say(problem(err));
  }
  armed = '';
  render();
}

function taskList() {
  if (tasks.length === 0) return [el('p', 'empty', 'Nothing active is assigned to you.')];
  const now = today();
  const ol = el('ol');
  for (const t of tasks) {
    const li = el('li');
    const due = dueOf(t);
    const side = el('span', 'side');
    side.append(el('span', due < now ? 'late' : '', dayText(due)));
    const done = el('button', armed === t.id ? 'primary' : '', armed === t.id ? 'Sure?' : 'Done');
    done.type = 'button';
    done.setAttribute('aria-label', `Mark ${t.title ?? 'task'} completed`);
    done.addEventListener('click', () => {
      if (armed === t.id) return void complete(t);
      armed = t.id;
      render();
    });
    side.append(done);
    const meta = el('span', 'meta');
    meta.append(priv(el('span', 'chip', projectOf(t).title)));
    if (t.importance === 'High') meta.append(el('span', 'chip hot', 'High'));
    if (t.dates?.type === 'Milestone') meta.append(el('span', 'chip lime', 'Milestone'));
    li.append(priv(el('span', 'name', t.title || 'Untitled task')), side, meta);
    ol.append(li);
  }
  return [ol];
}

const STATUS = { Green: 'On track', Yellow: 'At risk', Red: 'Off track', OnHold: 'On hold' };

function projectView() {
  const now = today();
  const groups = new Map();
  for (const t of tasks) {
    const p = projectOf(t);
    if (!groups.has(p.id)) groups.set(p.id, { ...p, open: 0, late: 0 });
    const g = groups.get(p.id);
    g.open += 1;
    if (dueOf(t) < now) g.late += 1;
  }
  const rows = [...groups.values()].sort((a, b) => b.open - a.open);
  if (rows.length === 0) return [el('p', 'empty', 'No active tasks to group.')];
  const most = Math.max(1, ...rows.map((r) => r.open));
  const width = 320;
  const rowH = 38;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${rows.length * rowH}`,
    role: 'img',
    'aria-label': `Tasks by project: ${rows.map((r) => `${r.title}, ${r.open} open, ${r.late} late`).join('; ')}`,
  });
  chart.setAttribute('data-dash-private', '');
  rows.forEach((r, i) => {
    const y = i * rowH;
    const status = STATUS[r.status] ?? '';
    const end = r.endDate ? ` · ends ${dayText(dayOf(r.endDate))}` : '';
    chart.append(svg('text', { x: 0, y: y + 13, class: 'label' }, r.title));
    chart.append(
      svg(
        'text',
        { x: width, y: y + 13, class: 'note', 'text-anchor': 'end' },
        `${r.open} open${r.late ? `, ${r.late} late` : ''}${status ? ` · ${status}` : ''}${end}`,
      ),
    );
    chart.append(svg('rect', { x: 0, y: y + 19, width, height: 10, rx: 2, class: 'track' }));
    chart.append(
      svg('rect', {
        x: 0,
        y: y + 19,
        width: (r.open / most) * width,
        height: 10,
        rx: 2,
        class: 'lime',
      }),
    );
    if (r.late > 0)
      chart.append(
        svg('rect', {
          x: 0,
          y: y + 19,
          width: (r.late / most) * width,
          height: 10,
          rx: 2,
          class: 'ink',
        }),
      );
  });
  const legend = el('div', 'legend');
  const open = el('span', '', 'Open');
  open.style.setProperty('--key', '#c9f24d');
  legend.append(open, el('span', '', 'Late'));
  return [chart, legend];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const late = tasks.filter((t) => dueOf(t) < today()).length;
  summary.textContent = `${tasks.length} active${late ? ` · ${late} late` : ''}`;
  body.replaceChildren(...(view === 'projects' ? projectView() : taskList()));
}

async function load() {
  try {
    const id = await me();
    const folders = await call('/folders?project=true', { cache: 3600 });
    projects = new Map(
      (folders.data ?? []).map((f) => [
        f.id,
        {
          title: f.title || 'Project',
          status: f.project?.status ?? '',
          endDate: f.project?.endDate ?? '',
        },
      ]),
    );
    const query = new URLSearchParams({
      responsibles: JSON.stringify([id]),
      status: JSON.stringify(['Active']),
      sortField: 'DueDate',
      sortOrder: 'Asc',
      pageSize: '500',
      fields: JSON.stringify(['parentIds', 'superParentIds']),
    });
    const { data } = await call(`/tasks?${query}`);
    tasks = (Array.isArray(data) ? data : []).sort((a, b) => dueOf(a).localeCompare(dueOf(b)));
    say('');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove(`me:${host()}`);
    dash.log('Wrike call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'tasks';
    armed = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
