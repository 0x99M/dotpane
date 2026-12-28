// Your Harvest week: hours per day as bars, totals per project, today's entries with stop and
// restart buttons, and a form to start a new timer. Entries reload every 5 minutes, your
// projects and tasks once an hour.
const API = 'https://api.harvestapp.com/v2';
const HEADERS = {
  authorization: 'Bearer {{secrets.HARVEST_TOKEN}}',
  'harvest-account-id': '{{secrets.HARVEST_ACCOUNT_ID}}',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;

const msg = document.getElementById('msg');
const week = document.getElementById('week');
const chart = document.getElementById('chart');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const form = /** @type {HTMLFormElement} */ (document.getElementById('start'));
const projectSelect = /** @type {HTMLSelectElement} */ (document.getElementById('project'));
const taskSelect = /** @type {HTMLSelectElement} */ (document.getElementById('task'));
const notesInput = /** @type {HTMLInputElement} */ (document.getElementById('notes'));
const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

let me = null;
let assignments = [];
let assignmentsAt = 0;
let entries = [];
let days = [];
let readAt = 0;
let tab = 'today';

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function option(text, value) {
  const o = el('option', '', text);
  o.value = value;
  return o;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const hm = (hours) => {
  const min = Math.max(Math.round((Number(hours) || 0) * 60), 0);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
};
const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hoursOf = (e) =>
  (Number(e.hours) || 0) + (e.is_running ? (Date.now() - readAt) / 3_600_000 : 0);

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: init.method ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Harvest did not accept the token or account ID. Check them in settings.');
  if (res.status === 422) {
    const data = /** @type {any} */ (await res.json().catch(() => ({})));
    throw new Error(`Harvest: ${String(data?.message ?? 'it could not do that')}`);
  }
  if (res.status === 429) throw new Error('Harvest is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Harvest answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function why(err) {
  dash.log('Harvest call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Harvest token and account ID in settings.';
  return err.code ? `Could not reach Harvest (${String(err.code)}).` : String(err.message);
}

function weekDays() {
  const now = new Date();
  const first = dash.props.weekStart === 'Sunday' ? 0 : 1;
  const back = (now.getDay() - first + 7) % 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  return Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * DAY + 3_600_000 * 2));
}

async function act(path, button, done) {
  button.disabled = true;
  try {
    await call(path, { method: 'PATCH' });
    show(done);
    await load(true);
  } catch (err) {
    button.disabled = false;
    show(why(err));
  }
}

function renderChart() {
  const todayIso = iso(new Date());
  const totals = days.map((d) =>
    entries
      .filter((e) => String(e.spent_date).slice(0, 10) === iso(d))
      .reduce((s, e) => s + hoursOf(e), 0),
  );
  const max = Math.max(...totals, Number(dash.props.targetHours) || 8, 1);
  const w = 280;
  const h = 70;
  const bw = w / 7;
  chart.replaceChildren();
  chart.setAttribute('viewBox', `0 0 ${w} ${h + 14}`);
  chart.setAttribute(
    'aria-label',
    `Hours per day: ${days.map((d, i) => `${dayName.format(d)} ${hm(totals[i])}`).join(', ')}`,
  );
  const goal = Number(dash.props.targetHours) || 8;
  const gy = h - (goal / max) * (h - 4);
  chart.append(svg('line', { x1: 0, x2: w, y1: gy, y2: gy, class: 'goal' }));
  days.forEach((d, i) => {
    const bh = (totals[i] / max) * (h - 4);
    const x = i * bw + 6;
    chart.append(
      svg('rect', {
        x,
        y: h - bh,
        width: bw - 12,
        height: Math.max(bh, 1),
        rx: 3,
        class: iso(d) === todayIso ? 'bar today' : 'bar',
      }),
    );
    const label = svg('text', { x: x + (bw - 12) / 2, y: h + 12, 'text-anchor': 'middle' });
    label.textContent = dayName.format(d);
    chart.append(label);
  });
  week.textContent = `${hm(totals.reduce((a, b) => a + b, 0))} this week`;
}

function renderToday() {
  const view = document.getElementById('view-today');
  const todayIso = iso(new Date());
  const mine = entries.filter((e) => String(e.spent_date).slice(0, 10) === todayIso);
  if (mine.length === 0)
    return view.replaceChildren(el('p', 'msg', 'No time tracked yet today. Start a timer below.'));
  const ul = el('ul');
  ul.append(
    ...mine.map((e) => {
      const li = el('li');
      const dot = el('span', 'dot');
      if (e.is_running) dot.classList.add('running');
      const button = el('button', 'act', e.is_running ? 'Stop' : 'Restart');
      button.type = 'button';
      button.setAttribute(
        'aria-label',
        `${e.is_running ? 'Stop' : 'Restart'} ${String(e.project?.name ?? 'entry')}`,
      );
      const id = encodeURIComponent(String(e.id));
      button.addEventListener('click', () =>
        e.is_running
          ? void act(`/time_entries/${id}/stop`, button, 'Timer stopped.')
          : void act(`/time_entries/${id}/restart`, button, 'Timer restarted.'),
      );
      const right = el('span', 'side');
      right.append(el('span', 'hours', hm(hoursOf(e))), button);
      li.append(
        dot,
        priv(el('span', 'name', String(e.project?.name ?? 'Project'))),
        right,
        priv(
          el(
            'span',
            'sub',
            [String(e.task?.name ?? ''), String(e.notes ?? '')].filter(Boolean).join(' · '),
          ),
        ),
      );
      return li;
    }),
  );
  view.replaceChildren(ul);
}

function renderProjects() {
  const view = document.getElementById('view-projects');
  const by = new Map();
  for (const e of entries) {
    const key = String(e.project?.id ?? '');
    const row = by.get(key) ?? {
      name: String(e.project?.name ?? 'Project'),
      client: String(e.client?.name ?? ''),
      hours: 0,
      billable: 0,
    };
    row.hours += hoursOf(e);
    if (e.billable) row.billable += hoursOf(e);
    by.set(key, row);
  }
  const rows = [...by.values()].sort((a, b) => b.hours - a.hours);
  if (rows.length === 0) return view.replaceChildren(el('p', 'msg', 'Nothing tracked this week.'));
  const top = Math.max(rows[0].hours, 0.01);
  const ul = el('ul');
  ul.append(
    ...rows.map((r) => {
      const li = el('li');
      const meter = el('span', 'meter sub');
      const fill = el('span', 'lime');
      fill.style.width = `${((r.hours / top) * 100).toFixed(1)}%`;
      meter.append(fill);
      li.append(
        el('span', 'dot'),
        priv(el('span', 'name', r.client ? `${r.name} · ${r.client}` : r.name)),
        el('span', 'side', `${hm(r.hours)} (${hm(r.billable)} billable)`),
        meter,
      );
      return li;
    }),
  );
  view.replaceChildren(ul);
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-today').hidden = tab !== 'today';
  document.getElementById('view-projects').hidden = tab !== 'projects';
  renderChart();
  renderToday();
  renderProjects();
}

function fillTasks() {
  const a = assignments.find((p) => String(p.project?.id) === projectSelect.value);
  taskSelect.replaceChildren(
    ...(a?.task_assignments ?? [])
      .filter((t) => t?.is_active !== false)
      .map((t) => option(String(t.task?.name ?? ''), String(t.task?.id ?? ''))),
  );
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  try {
    if (!me) me = await call('/users/me');
    if (Date.now() - assignmentsAt > 3_600_000) {
      const data = await call('/users/me/project_assignments?per_page=100');
      assignments = (data.project_assignments ?? []).filter((a) => a && a.is_active !== false);
      assignmentsAt = Date.now();
      const chosen = projectSelect.value;
      projectSelect.replaceChildren(
        ...assignments.map((a) =>
          option(
            `${String(a.project?.name ?? '')}${a.client?.name ? ` · ${String(a.client.name)}` : ''}`,
            String(a.project?.id ?? ''),
          ),
        ),
      );
      if (chosen) projectSelect.value = chosen;
      fillTasks();
      form.hidden = assignments.length === 0;
    }
    days = weekDays();
    const data = await call(
      `/time_entries?user_id=${encodeURIComponent(String(me.id))}&from=${iso(days[0])}&to=${iso(days[6])}&per_page=200`,
    );
    readAt = Date.now();
    entries = (Array.isArray(data.time_entries) ? data.time_entries : []).filter(Boolean);
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'today';
    render();
  });
projectSelect.addEventListener('change', fillTasks);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!projectSelect.value || !taskSelect.value) return show('Pick a project and a task first.');
  const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
  button.disabled = true;
  try {
    await call('/time_entries', {
      method: 'POST',
      body: JSON.stringify({
        project_id: Number(projectSelect.value),
        task_id: Number(taskSelect.value),
        spent_date: iso(new Date()),
        notes: notesInput.value.trim() || undefined,
      }),
    });
    notesInput.value = '';
    show('Timer started.');
    tab = 'today';
    await load(true);
  } catch (err) {
    show(why(err));
  }
  button.disabled = false;
});

setInterval(() => {
  if (entries.some((e) => e.is_running)) render();
}, 60_000);
dash.refresh(300, load);
dash.onProps(load);
