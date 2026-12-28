// Your Everhour week every 10 minutes: hours per day stacked by project, totals per project, and this
// week's tasks with Start and Stop buttons for the timer (it ticks locally between reads).
const API = 'https://api.everhour.com';
const AUTH = { 'x-api-key': '{{secrets.EVERHOUR_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const COLORS = ['#c9f24d', '#1a1c1f', '#7a8a2e', '#9aa3ae', '#3f5800'];
const body = document.getElementById('body');
const summary = document.getElementById('summary');
const banner = document.getElementById('banner');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'week';
let records = [];
let projects = null;
let timer = null;
let tick = 0;
let busy = false;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Everhour answered ${err.status}; check the API key.`;
  if (err?.status) return `Everhour answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Everhour API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Everhour did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Everhour (${code}).`
    : 'Everhour sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('everhour'), { status: res.status });
  const text = await res.text();
  return /** @type {any} */ (text ? JSON.parse(text) : null);
}

async function me() {
  const stored = await dash.storage.get('me');
  if (typeof stored === 'number') return stored;
  const user = await call('/users/me');
  if (typeof user?.id !== 'number') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set('me', user.id);
  return user.id;
}

const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => key(new Date());

function weekDays() {
  const now = new Date();
  const monday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - ((now.getDay() + 6) % 7),
  );
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    return key(d);
  });
}

function clock(seconds, withSeconds = false) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return withSeconds ? `${h}:${pad(m)}:${pad(s % 60)}` : `${h}h ${pad(m)}m`;
}

const live = () => (timer ? timer.duration + (Date.now() - timer.at) / 1000 : 0);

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

const projectName = (id) => projects?.get(id) ?? 'No project';
const projectOf = (r) => r.task?.projects?.[0] ?? '-';

/** Records plus the running timer counted as today's time on its task. */
function entries() {
  const list = records.map((r) => ({
    date: String(r.date ?? ''),
    seconds: Number(r.time) || 0,
    task: r.task ?? null,
    project: projectOf(r),
  }));
  if (timer)
    list.push({ date: today(), seconds: live(), task: timer.task, project: timer.project });
  return list;
}

function weekView() {
  const days = weekDays();
  const all = entries();
  const totals = new Map();
  for (const e of all) totals.set(e.project, (totals.get(e.project) ?? 0) + e.seconds);
  const top = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([p]) => p);
  const colorOf = (p) => COLORS[top.includes(p) ? top.indexOf(p) : 4];
  const perDay = days.map((d) => {
    const parts = new Map();
    for (const e of all.filter((x) => x.date === d)) {
      const p = top.includes(e.project) ? e.project : 'other';
      parts.set(p, (parts.get(p) ?? 0) + e.seconds);
    }
    return { d, parts, sum: [...parts.values()].reduce((a, b) => a + b, 0) };
  });
  const most = Math.max(8 * 3600, ...perDay.map((x) => x.sum));
  const width = 320;
  const height = 130;
  const slot = width / 7;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${height + 32}`,
    role: 'img',
    'aria-label': `Hours per day this week: ${perDay.map((x) => `${x.d} ${clock(x.sum)}`).join('; ')}`,
  });
  perDay.forEach((x, i) => {
    const bx = i * slot + 6;
    let y = height;
    for (const p of [...top, 'other']) {
      const s = x.parts.get(p) ?? 0;
      if (s <= 0) continue;
      const h = (s / most) * (height - 14);
      y -= h;
      const r = svg('rect', { x: bx, y, width: slot - 12, height: h });
      r.setAttribute('fill', p === 'other' ? COLORS[4] : colorOf(p));
      chart.append(r);
    }
    if (x.sum > 0)
      chart.append(
        svg(
          'text',
          { x: bx + (slot - 12) / 2, y: y - 3, class: 'note', 'text-anchor': 'middle' },
          (x.sum / 3600).toFixed(1),
        ),
      );
    const label = new Date(`${x.d}T12:00:00`).toLocaleDateString([], { weekday: 'short' });
    chart.append(
      svg(
        'text',
        {
          x: bx + (slot - 12) / 2,
          y: height + 16,
          class: x.d === today() ? 'label' : 'note',
          'text-anchor': 'middle',
        },
        label,
      ),
    );
  });
  const legend = el('div', 'legend');
  for (const p of top) {
    const k = el('span', '', projectName(p));
    k.style.setProperty('--key', colorOf(p));
    legend.append(k);
  }
  if (totals.size > top.length) {
    const k = el('span', '', 'Other');
    k.style.setProperty('--key', COLORS[4]);
    legend.append(k);
  }
  return all.length > 0 ? [chart, legend] : [el('p', 'empty', 'No time tracked this week yet.')];
}

function projectView() {
  const totals = new Map();
  for (const e of entries()) totals.set(e.project, (totals.get(e.project) ?? 0) + e.seconds);
  const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  if (rows.length === 0) return [el('p', 'empty', 'No time tracked this week yet.')];
  const sum = rows.reduce((a, [, s]) => a + s, 0);
  const ol = el('ol');
  for (const [p, s] of rows) {
    const li = el('li');
    li.append(el('span', 'name', projectName(p)), el('span', 'side', clock(s)));
    const track = el('span', 'meter');
    const fill = el('span');
    fill.style.width = `${(s / sum) * 100}%`;
    track.append(fill);
    li.append(track);
    ol.append(li);
  }
  return [ol];
}

function taskView() {
  const tasks = new Map();
  for (const e of entries()) {
    if (!e.task?.id) continue;
    const t = tasks.get(e.task.id) ?? { task: e.task, project: e.project, seconds: 0 };
    t.seconds += e.seconds;
    tasks.set(e.task.id, t);
  }
  const rows = [...tasks.values()].sort((a, b) => b.seconds - a.seconds);
  if (rows.length === 0) return [el('p', 'empty', 'Track time on a task once to start it here.')];
  const ol = el('ol');
  for (const t of rows) {
    const li = el('li');
    const side = el('span', 'side', clock(t.seconds));
    const on = timer?.task?.id === t.task.id;
    const btn = /** @type {HTMLButtonElement} */ (
      el('button', on ? 'primary' : '', on ? 'Stop' : 'Start')
    );
    btn.type = 'button';
    btn.disabled = busy;
    btn.setAttribute('aria-label', `${on ? 'Stop' : 'Start'} timer on ${t.task.name ?? 'task'}`);
    btn.addEventListener('click', () => void (on ? stop() : start(t.task.id)));
    side.append(btn);
    li.append(el('span', 'name', t.task.name || 'Task'), side);
    li.append(el('span', 'meta', projectName(t.project)));
    ol.append(li);
  }
  return [ol];
}

async function start(taskId) {
  busy = true;
  render();
  try {
    await call('/timers', {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ task: taskId, userDate: today() }),
    });
    say('Timer started.');
  } catch (err) {
    say(problem(err));
  }
  busy = false;
  await load();
}

async function stop() {
  busy = true;
  render();
  try {
    await call('/timers/current', { method: 'DELETE' });
    say('Timer stopped and saved.');
  } catch (err) {
    say(problem(err));
  }
  busy = false;
  await load();
}

function paintBanner() {
  banner.hidden = !timer;
  if (!timer) return;
  const stopBtn = /** @type {HTMLButtonElement} */ (el('button', '', 'Stop'));
  stopBtn.type = 'button';
  stopBtn.disabled = busy;
  stopBtn.addEventListener('click', () => void stop());
  banner.replaceChildren(
    el('span', '', `● ${timer.task?.name || 'Timer'} · ${clock(live(), true)}`),
    stopBtn,
  );
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  const week = entries().reduce((a, e) => a + e.seconds, 0);
  const day = entries()
    .filter((e) => e.date === today())
    .reduce((a, e) => a + e.seconds, 0);
  summary.textContent = `${clock(day)} today · ${clock(week)} this week`;
  paintBanner();
  body.replaceChildren(
    ...(view === 'projects' ? projectView() : view === 'tasks' ? taskView() : weekView()),
  );
}

async function load() {
  try {
    const id = await me();
    if (!projects) {
      const list = await call('/projects');
      projects = new Map((Array.isArray(list) ? list : []).map((p) => [p.id, p.name || 'Project']));
    }
    const days = weekDays();
    const data = await call(`/users/${id}/time?from=${days[0]}&to=${days[6]}&limit=2000`);
    records = Array.isArray(data) ? data : [];
    const current = await call('/timers/current');
    timer =
      current?.status === 'active'
        ? {
            task: current.task ?? null,
            project: current.task?.projects?.[0] ?? '-',
            duration: Number(current.duration) || 0,
            at: Date.now(),
          }
        : null;
    render();
    clearInterval(tick);
    if (timer) tick = setInterval(paintBanner, 1000);
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove('me');
    dash.log('Everhour call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'week';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
