// Your open ClickUp tasks and this week's time entries, every 10 minutes: time tracked per task,
// a breakdown by list, and status changes (the list's statuses are fetched when you open one).
const API = 'https://api.clickup.com/api/v2';
const AUTH = { authorization: '{{secrets.CLICKUP_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const running = document.getElementById('running');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'tasks';
let tasks = [];
let entries = [];
const statuses = new Map();

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

const statusText = (status) =>
  status === 401 ? 'ClickUp answered 401; check the token.' : `ClickUp answered ${status}.`;

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your ClickUp token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'ClickUp did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach ClickUp (${code}).`
    : 'ClickUp sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('clickup'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const storeKey = () =>
  `ids:${String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase()}`;

async function ids() {
  const stored = /** @type {any} */ (await dash.storage.get(storeKey()));
  if (stored && typeof stored.team === 'string') return stored;
  const name = String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase();
  const { user } = await call('/user');
  const { teams } = await call('/team');
  const team = (teams ?? []).find((t) => String(t.name).toLowerCase() === name) ?? teams?.[0];
  if (!team || !user) throw Object.assign(new Error('none'), { status: 404 });
  const value = { user: String(user.id), team: String(team.id) };
  await dash.storage.set(storeKey(), value);
  return value;
}

function hours(ms) {
  const min = Math.round(ms / 60000);
  if (!Number.isFinite(min) || min <= 0) return '0m';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

/** Milliseconds tracked by an entry; a running one has a negative duration in ClickUp. */
function entryMs(e) {
  const d = Number(e.duration);
  if (Number.isFinite(d) && d >= 0) return d;
  const start = Number(e.start);
  return Number.isFinite(start) ? Math.max(0, Date.now() - start) : 0;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name', 'where'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function statusChip(t) {
  const chip = el('button', 'status');
  chip.type = 'button';
  chip.setAttribute('aria-label', `Status ${t.status?.status ?? ''}; change`);
  if (typeof t.status?.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(t.status.color))
    chip.style.color = t.status.color;
  chip.append(el('span', '', t.status?.status ?? ''));
  chip.addEventListener('click', () => void pickStatus(t, chip));
  return chip;
}

async function pickStatus(task, chip) {
  const listId = task.list?.id;
  if (!listId) return;
  try {
    if (!statuses.has(listId)) {
      const list = await call(`/list/${encodeURIComponent(listId)}`);
      statuses.set(listId, list.statuses ?? []);
    }
  } catch (err) {
    return say(problem(err));
  }
  const select = el('select');
  select.setAttribute('aria-label', 'New status');
  for (const s of statuses.get(listId)) {
    const o = el('option', '', s.status);
    o.value = s.status;
    o.selected = s.status === task.status?.status;
    select.append(o);
  }
  select.addEventListener('change', () => void setStatus(task, select.value));
  select.addEventListener('blur', () => render());
  chip.replaceWith(select);
  select.focus();
}

async function setStatus(task, status) {
  try {
    const updated = await call(`/task/${encodeURIComponent(task.id)}`, {
      method: 'PUT',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const closed = updated.status?.type === 'closed' || updated.status?.type === 'done';
    tasks = closed
      ? tasks.filter((t) => t.id !== task.id)
      : tasks.map((t) => (t.id === task.id ? { ...t, status: updated.status } : t));
    say(closed ? `Closed: ${task.name ?? ''}` : '');
  } catch (err) {
    say(problem(err));
  }
  render();
}

function taskList() {
  const now = Date.now();
  const tracked = new Map();
  for (const e of entries)
    if (e.task?.id) tracked.set(e.task.id, (tracked.get(e.task.id) ?? 0) + entryMs(e));
  const ol = el('ol');
  for (const t of tasks) {
    const li = el('li');
    const due = Number(t.due_date);
    const dueEl = el('span', t.due_date && due < now ? 'due late' : 'due');
    dueEl.textContent =
      t.due_date && Number.isFinite(due)
        ? new Date(due).toLocaleDateString([], {
            day: 'numeric',
            month: 'short',
          })
        : '';
    const meta = el('span', 'meta');
    const where = [t.list?.name, t.priority?.priority ? `${t.priority.priority} priority` : '']
      .filter(Boolean)
      .join(' · ');
    const week = tracked.get(t.id) ?? 0;
    const total = Number(t.time_spent) || 0;
    const time = el(
      'span',
      'time',
      week > 0 || total > 0 ? `${hours(week)} this week · ${hours(total)} total` : '',
    );
    meta.append(statusChip(t), el('span', 'where', where), time);
    li.append(el('span', 'name', t.name ?? ''), dueEl, meta);
    ol.append(li);
  }
  return tasks.length > 0 ? [ol] : [el('p', 'empty', 'Nothing assigned to you is open.')];
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function lists() {
  const map = new Map();
  const get = (id, name) => {
    if (!map.has(id)) map.set(id, { name: name ?? 'List', open: 0, late: 0, ms: 0 });
    return map.get(id);
  };
  const now = Date.now();
  for (const t of tasks) {
    const l = get(t.list?.id ?? '-', t.list?.name);
    l.open += 1;
    if (t.due_date && Number(t.due_date) < now) l.late += 1;
  }
  for (const e of entries)
    get(e.task_location?.list_id ?? '-', e.task_location?.list_name).ms += entryMs(e);
  const rows = [...map.values()].sort((a, b) => b.ms - a.ms || b.open - a.open);
  if (rows.length === 0) return [el('p', 'empty', 'No tasks or time this week.')];
  const mostOpen = Math.max(1, ...rows.map((r) => r.open));
  const mostMs = Math.max(1, ...rows.map((r) => r.ms));
  const width = 320;
  const rowH = 44;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${rows.length * rowH}`,
    role: 'img',
    'aria-label': `By list: ${rows.map((r) => `${r.name}, ${r.open} open, ${hours(r.ms)} tracked`).join('; ')}`,
  });
  rows.forEach((r, i) => {
    const y = i * rowH;
    chart.append(svg('text', { x: 0, y: y + 13, class: 'label' }, r.name));
    chart.append(
      svg(
        'text',
        { x: width, y: y + 13, class: 'note', 'text-anchor': 'end' },
        `${r.open} open${r.late > 0 ? `, ${r.late} late` : ''} · ${hours(r.ms)}`,
      ),
    );
    chart.append(svg('rect', { x: 0, y: y + 19, width, height: 8, rx: 2, class: 'track' }));
    chart.append(
      svg('rect', {
        x: 0,
        y: y + 19,
        width: (r.open / mostOpen) * width,
        height: 8,
        rx: 2,
        class: 'open',
      }),
    );
    chart.append(svg('rect', { x: 0, y: y + 29, width, height: 8, rx: 2, class: 'track' }));
    if (r.ms > 0)
      chart.append(
        svg('rect', {
          x: 0,
          y: y + 29,
          width: (r.ms / mostMs) * width,
          height: 8,
          rx: 2,
          class: 'tracked',
        }),
      );
  });
  const legend = el('div', 'legend');
  legend.append(el('span', 'k-open', 'Open tasks'), el('span', 'k-tracked', 'Tracked this week'));
  return [chart, legend];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const total = entries.reduce((sum, e) => sum + entryMs(e), 0);
  summary.textContent = `${tasks.length} open · ${hours(total)} tracked this week`;
  const live = entries.find((e) => Number(e.duration) < 0);
  running.hidden = !live;
  running.textContent = live
    ? `Timer running on ${live.task?.name ?? 'a task'} since ${new Date(Number(live.start)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
  body.replaceChildren(...(view === 'lists' ? lists() : taskList()));
}

async function load() {
  try {
    const { user, team } = await ids();
    const data = await call(
      `/team/${team}/task?assignees[]=${encodeURIComponent(user)}&subtasks=true&include_closed=false&order_by=due_date`,
    );
    const dueOf = (t) => (t.due_date ? Number(t.due_date) : Infinity);
    tasks = (data.tasks ?? [])
      .filter((t) => t.status?.type !== 'closed' && t.status?.type !== 'done')
      .sort((a, b) => dueOf(a) - dueOf(b));
    const now = new Date();
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - ((now.getDay() + 6) % 7),
    );
    const time = await call(
      `/team/${team}/time_entries?start_date=${monday.getTime()}&end_date=${now.getTime()}`,
    );
    entries = time.data ?? [];
    say('');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove(storeKey());
    dash.log('ClickUp call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'tasks';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
