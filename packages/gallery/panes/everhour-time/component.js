// Today's tracked time in Everhour every 5 minutes: the total against a daily goal, a running timer
// that ticks locally, and the time per task. Your user ID is looked up once and kept in storage.
const API = 'https://api.everhour.com';
const AUTH = { 'x-api-key': '{{secrets.EVERHOUR_KEY}}' };
const total = document.getElementById('total');
const goal = document.getElementById('goal');
const bar = document.getElementById('bar');
const running = document.getElementById('running');
const list = document.getElementById('list');
const message = document.getElementById('message');

let logged = 0;
let timer = null;
let tick = 0;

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

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('everhour'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function me() {
  const stored = await dash.storage.get('me');
  if (typeof stored === 'number') return stored;
  const user = await get('/users/me');
  if (typeof user?.id !== 'number') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set('me', user.id);
  return user.id;
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function clock(seconds, withSeconds = false) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return withSeconds ? `${h}:${pad(m)}:${pad(s % 60)}` : `${h}h ${pad(m)}m`;
}

/** Seconds on the running timer now, counted on from when it was read. */
const live = () => (timer ? timer.duration + (Date.now() - timer.at) / 1000 : 0);

function paint() {
  const goalHours = Math.min(24, Math.max(1, Number(dash.props.goal) || 8));
  const sum = logged + live();
  total.textContent = clock(sum);
  goal.textContent = `of ${goalHours}h goal`;
  bar.style.width = `${Math.min(100, (sum / (goalHours * 3600)) * 100)}%`;
  running.hidden = !timer;
  if (timer) running.textContent = `● ${timer.name} · ${clock(live(), true)}`;
}

async function load() {
  try {
    const id = await me();
    const day = today();
    const records = await get(`/users/${id}/time?from=${day}&to=${day}&limit=500`);
    const current = await get('/timers/current');
    const byTask = new Map();
    logged = 0;
    for (const r of Array.isArray(records) ? records : []) {
      const seconds = Number(r.time) || 0;
      logged += seconds;
      const key = r.task?.id ?? `note:${r.comment ?? ''}`;
      const row = byTask.get(key) ?? { name: r.task?.name || r.comment || 'No task', seconds: 0 };
      row.seconds += seconds;
      byTask.set(key, row);
    }
    timer =
      current?.status === 'active'
        ? {
            name: current.task?.name || current.comment || 'Timer',
            duration: Number(current.duration) || 0,
            at: Date.now(),
          }
        : null;
    const rows = [...byTask.values()].sort((a, b) => b.seconds - a.seconds);
    list.replaceChildren(
      ...rows.map((r) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = r.name;
        const time = document.createElement('span');
        time.className = 'side';
        time.textContent = clock(r.seconds);
        li.append(name, time);
        return li;
      }),
    );
    say(rows.length === 0 && !timer ? 'No time tracked yet today.' : '');
    paint();
    clearInterval(tick);
    if (timer) tick = setInterval(paint, 1000);
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove('me');
    dash.log('Everhour call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
