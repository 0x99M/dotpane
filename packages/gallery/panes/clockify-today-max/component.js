// A Clockify timer: start and stop it from the pane, with today's and this week's totals and a
// chart of the week by project. It reads the week every 10 minutes (the Free plan allows 30 API
// calls an hour) and counts a running timer up locally.
const HOSTS = {
  Global: 'api.clockify.me',
  'EU (Germany)': 'euc1.clockify.me',
  USA: 'use2.clockify.me',
  UK: 'euw2.clockify.me',
  Australia: 'apse2.clockify.me',
};
const AUTH = { 'x-api-key': '{{secrets.CLOCKIFY_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const form = /** @type {HTMLFormElement} */ (document.getElementById('timer'));
const desc = /** @type {HTMLInputElement} */ (document.getElementById('desc'));
const projectSelect = /** @type {HTMLSelectElement} */ (document.getElementById('project'));
const elapsed = document.getElementById('elapsed');
const toggle = /** @type {HTMLButtonElement} */ (document.getElementById('toggle'));
const todayEl = document.getElementById('today');
const weekEl = document.getElementById('week');
const chart = document.getElementById('chart');
const legend = document.getElementById('legend');
const message = document.getElementById('message');

let entries = [];
let projects = [];
let projectsAt = 0;
let user = null;
let ticking = 0;
let busy = false;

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
const color = (c) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#8590a2');

function clock(ms, seconds = false) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  return seconds ? `${h}:${m}:${String(s % 60).padStart(2, '0')}` : `${h}:${m}`;
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${base()}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('clockify'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function me() {
  const key = `me:${String(dash.props.region)}`;
  const stored = /** @type {any} */ (await dash.storage.get(key));
  if (stored && typeof stored.id === 'string') return stored;
  const u = await call('/user');
  const value = {
    id: String(u.id),
    ws: String(u.activeWorkspace ?? u.defaultWorkspace),
  };
  await dash.storage.set(key, value);
  return value;
}

function bounds(e) {
  const start = Date.parse(e.timeInterval?.start ?? '');
  const end = e.timeInterval?.end ? Date.parse(e.timeInterval.end) : Date.now();
  return Number.isNaN(start) || Number.isNaN(end) ? null : { start, end: Math.max(start, end) };
}

const span = (e) => {
  const b = bounds(e);
  return b ? b.end - b.start : 0;
};

function weekStart() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
}

function tick() {
  clearTimeout(ticking);
  const live = entries.find((e) => !e.timeInterval?.end);
  form.classList.toggle('on', Boolean(live));
  toggle.textContent = live ? 'Stop' : 'Start';
  elapsed.textContent = live ? clock(span(live), true) : '0:00:00';
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  todayEl.textContent = clock(
    entries.filter((e) => (bounds(e)?.start ?? 0) >= midnight).reduce((s, e) => s + span(e), 0),
  );
  weekEl.textContent = clock(entries.reduce((s, e) => s + span(e), 0));
  if (live) ticking = setTimeout(tick, 1000 - (Date.now() % 1000));
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawWeek() {
  const monday = weekStart();
  const days = Array.from(
    { length: 7 },
    (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i),
  );
  const byProject = new Map();
  const perDay = days.map(() => new Map());
  for (const e of entries) {
    const b = bounds(e);
    if (!b) continue;
    const i = days.findIndex(
      (d, k) => b.start >= d.getTime() && (k === 6 || b.start < days[k + 1].getTime()),
    );
    if (i < 0) continue;
    const id = e.projectId ?? '';
    perDay[i].set(id, (perDay[i].get(id) ?? 0) + (b.end - b.start));
    const p = byProject.get(id) ?? {
      name: e.project?.name ?? projects.find((x) => x.id === id)?.name ?? 'No project',
      color: color(e.project?.color ?? projects.find((x) => x.id === id)?.color),
      ms: 0,
    };
    p.ms += b.end - b.start;
    byProject.set(id, p);
  }
  const totals = perDay.map((m) => [...m.values()].reduce((s, v) => s + v, 0));
  const most = Math.max(3600_000, ...totals);
  const width = 320;
  const height = 120;
  const slot = width / 7;
  const todayIndex = (new Date().getDay() + 6) % 7;
  const label = days
    .map((d, i) => `${d.toLocaleDateString([], { weekday: 'short' })} ${clock(totals[i])}`)
    .join(', ');
  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `Hours per day this week: ${label}`,
  });
  days.forEach((d, i) => {
    const x = i * slot + slot * 0.18;
    const w = slot * 0.64;
    if (i === todayIndex)
      root.append(
        svg('rect', {
          x: i * slot + 2,
          y: height - 16,
          width: slot - 4,
          height: 14,
          rx: 3,
          class: 'today-mark',
        }),
      );
    let y = height - 20;
    for (const [id, ms] of perDay[i]) {
      const h = (ms / most) * (height - 36);
      y -= h;
      root.append(
        svg('rect', {
          x,
          y,
          width: w,
          height: Math.max(h, 0.5),
          fill: byProject.get(id)?.color ?? '#8590a2',
        }),
      );
    }
    if (totals[i] > 0)
      root.append(
        svg('text', { x: i * slot + slot / 2, y: y - 3, class: 'value' }, clock(totals[i])),
      );
    root.append(
      svg(
        'text',
        { x: i * slot + slot / 2, y: height - 5, class: 'axis' },
        d.toLocaleDateString([], { weekday: 'narrow' }),
      ),
    );
  });
  root.append(
    svg('line', {
      x1: 0,
      x2: width,
      y1: height - 20,
      y2: height - 20,
      class: 'base',
    }),
  );
  chart.replaceChildren(root);
  legend.replaceChildren(
    ...[...byProject.values()]
      .sort((a, b) => b.ms - a.ms)
      .map((p) => {
        const li = document.createElement('li');
        li.dataset.dashPrivate = '';
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.style.background = p.color;
        const b = document.createElement('b');
        b.textContent = clock(p.ms);
        li.append(dot, p.name, b);
        return li;
      }),
  );
}

function fillProjects() {
  const chosen = projectSelect.value;
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'No project';
  projectSelect.replaceChildren(
    none,
    ...projects.map((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.clientName ? `${p.name} · ${p.clientName}` : p.name;
      return o;
    }),
  );
  projectSelect.value = projects.some((p) => p.id === chosen) ? chosen : '';
}

function render() {
  const live = entries.find((e) => !e.timeInterval?.end);
  if (live && document.activeElement !== desc) {
    desc.value = live.description ?? '';
    if (live.projectId) projectSelect.value = live.projectId;
  }
  desc.disabled = Boolean(live);
  projectSelect.disabled = Boolean(live);
  drawWeek();
  tick();
}

async function load() {
  try {
    user = await me();
    if (Date.now() - projectsAt > 3600_000) {
      const list = await call(`/workspaces/${user.ws}/projects?archived=false&page-size=200`);
      projects = Array.isArray(list) ? list : [];
      projectsAt = Date.now();
      fillProjects();
    }
    const data = await call(
      `/workspaces/${user.ws}/user/${user.id}/time-entries?start=${iso(weekStart())}&hydrated=true&page-size=500`,
    );
    entries = (Array.isArray(data) ? data : []).filter((e) => e.type !== 'BREAK');
    say('');
    render();
  } catch (err) {
    if (err?.status === 401 || err?.status === 403 || err?.status === 404)
      await dash.storage.remove(`me:${String(dash.props.region)}`);
    dash.log('Clockify call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy || !user) return;
  busy = true;
  const live = entries.find((e) => !e.timeInterval?.end);
  void (async () => {
    try {
      if (live) {
        const stopped = await call(`/workspaces/${user.ws}/user/${user.id}/time-entries`, {
          method: 'PATCH',
          headers: { ...AUTH, 'content-type': 'application/json' },
          body: JSON.stringify({ end: iso(new Date()) }),
        });
        entries = entries.map((e) =>
          e.id === live.id
            ? {
                ...e,
                timeInterval: stopped.timeInterval ?? {
                  ...e.timeInterval,
                  end: iso(new Date()),
                },
              }
            : e,
        );
        desc.value = '';
        say(`Stopped after ${clock(span(entries.find((e) => e.id === live.id) ?? live))}.`);
      } else {
        const entry = {
          start: iso(new Date()),
          description: desc.value.trim(),
        };
        if (projectSelect.value !== '') entry.projectId = projectSelect.value;
        const started = await call(`/workspaces/${user.ws}/time-entries`, {
          method: 'POST',
          headers: { ...AUTH, 'content-type': 'application/json' },
          body: JSON.stringify(entry),
        });
        const project = projects.find((p) => p.id === started.projectId);
        entries = [...entries, { ...started, project: project ?? null }];
        say('');
      }
    } catch (err) {
      say(problem(err));
    }
    busy = false;
    render();
  })();
});

dash.refresh(600, load);
dash.onProps(() => {
  projectsAt = 0;
  void load();
});
