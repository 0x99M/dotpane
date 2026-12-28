// Shows the time tracked in Clockify today, by project, and the running timer. It asks every
// 5 minutes (the Free plan allows 30 API calls an hour) and counts the running timer up locally.
const HOSTS = {
  Global: 'api.clockify.me',
  'EU (Germany)': 'euc1.clockify.me',
  USA: 'use2.clockify.me',
  UK: 'euw2.clockify.me',
  Australia: 'apse2.clockify.me',
};
const AUTH = { 'x-api-key': '{{secrets.CLOCKIFY_KEY}}' };
const total = document.getElementById('total');
const runningBox = document.getElementById('running');
const runDot = document.getElementById('runDot');
const runName = document.getElementById('runName');
const runTime = document.getElementById('runTime');
const list = document.getElementById('list');
const message = document.getElementById('message');

let entries = [];
let ticking = 0;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function statusText(status) {
  if (status === 401 || status === 403)
    return `Clockify answered ${status}; check the API key and the region in settings.`;
  if (status === 429) return 'Clockify says too many requests; it will try again.';
  return `Clockify answered ${status}.`;
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Clockify API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Clockify did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Clockify (${code}).`
    : 'Clockify sent an answer the pane could not read.';
}

const base = () => `https://${HOSTS[String(dash.props.region)] ?? HOSTS.Global}/api/v1`;
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const color = (c) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#1a1c1f');

function clock(ms, seconds = false) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  return seconds ? `${h}:${m}:${String(s % 60).padStart(2, '0')}` : `${h}:${m}`;
}

async function get(path) {
  const res = await dash.fetch(`${base()}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('clockify'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

/** Your user ID and active workspace, looked up once per region. */
async function me() {
  const key = `me:${String(dash.props.region)}`;
  const stored = /** @type {any} */ (await dash.storage.get(key));
  if (stored && typeof stored.id === 'string') return stored;
  const user = await get('/user');
  const value = {
    id: String(user.id),
    ws: String(user.activeWorkspace ?? user.defaultWorkspace),
  };
  await dash.storage.set(key, value);
  return value;
}

function span(e) {
  const start = Date.parse(e.timeInterval?.start ?? '');
  const end = e.timeInterval?.end ? Date.parse(e.timeInterval.end) : Date.now();
  return Number.isNaN(start) || Number.isNaN(end) ? 0 : Math.max(0, end - start);
}

function tick() {
  clearTimeout(ticking);
  const sum = entries.reduce((s, e) => s + span(e), 0);
  total.textContent = clock(sum);
  const live = entries.find((e) => !e.timeInterval?.end);
  runningBox.hidden = !live;
  if (live) {
    runDot.style.background = color(live.project?.color);
    runName.textContent = live.description || live.project?.name || 'Running timer';
    runTime.textContent = clock(span(live), true);
    ticking = setTimeout(tick, 1000 - (Date.now() % 1000));
  }
}

function render() {
  const projects = new Map();
  for (const e of entries) {
    const id = e.projectId ?? '';
    const p = projects.get(id) ?? {
      name: e.project?.name ?? 'No project',
      color: color(e.project?.color),
      ms: 0,
    };
    p.ms += span(e);
    projects.set(id, p);
  }
  const rows = [...projects.values()].sort((a, b) => b.ms - a.ms);
  const most = Math.max(1, ...rows.map((r) => r.ms));
  list.replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = r.color;
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = r.name;
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = clock(r.ms);
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = `${(r.ms / most) * 100}%`;
      fill.style.background = r.color;
      bar.append(fill);
      li.append(dot, name, time, bar);
      return li;
    }),
  );
  say(entries.length === 0 ? 'Nothing tracked yet today.' : '');
  tick();
}

async function load() {
  try {
    const { id, ws } = await me();
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const data = await get(
      `/workspaces/${ws}/user/${id}/time-entries?start=${iso(midnight)}&hydrated=true&page-size=200`,
    );
    entries = (Array.isArray(data) ? data : []).filter((e) => e.type !== 'BREAK');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 403 || err?.status === 404)
      await dash.storage.remove(`me:${String(dash.props.region)}`);
    dash.log('Clockify call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
