// BugSnag triage: every 10 minutes the errors in the chosen tab with a 14-day trend each; every 30
// minutes the project's 7-day event chart and 30-day stability. Fix and Ignore update an error after a second click.
const HOSTS = {
  'app.bugsnag.com': 'api.bugsnag.com',
  'app.bugsnag.smartbear.com': 'api.bugsnag.smartbear.com',
};
const SORTS = { 'Last seen': 'last_seen', Events: 'events', Users: 'users' };
const TONES = { error: 'bad', warning: 'warn', info: 'info' };
const TAB_NAMES = { open: 'open', for_review: 'for review', snoozed: 'snoozed' };
const AUTH = {
  authorization: 'token {{secrets.BUGSNAG_TOKEN}}',
  'x-version': '2',
  accept: 'application/json',
};
const SVG = 'http://www.w3.org/2000/svg';

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let found = { key: '', at: 0, project: null };
let slow = { key: '', at: 0, buckets: [], stability: null };
let errors = [];
let total = 0;
let tab = 'open';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name', 'sub'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('BugSnag call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your BugSnag auth token in settings.';
  return err.code ? `Could not reach BugSnag (${String(err.code)}).` : String(err.message);
}

function ago(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const num = (n) => (Number(n) || 0).toLocaleString();
const pct = (x) => `${(x * 100).toFixed(2)}%`;
const host = () => HOSTS[String(dash.props.region)] ?? 'api.bugsnag.com';
const filter = (field, value) =>
  `filters%5B${field}%5D%5B%5D%5Btype%5D=eq&filters%5B${field}%5D%5B%5D%5Bvalue%5D=${encodeURIComponent(value)}`;

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}${path}`, {
    ...init,
    headers: { ...AUTH, ...(init.headers ?? {}) },
  });
  if (res.status === 401) throw new Error('BugSnag answered 401. Check the auth token.');
  if (res.status === 403) throw new Error('BugSnag answered 403. The token may lack access.');
  if (res.status === 429) throw new Error('BugSnag is rate limiting. It will retry shortly.');
  if (!res.ok) throw new Error(`BugSnag answered ${res.status}.`);
  return res;
}

async function findProject() {
  const want = String(dash.props.project ?? '').trim();
  const key = `${host()}|${want.toLowerCase()}`;
  if (found.project && found.key === key && Date.now() - found.at < 3600000) return found.project;
  const orgs = /** @type {any} */ (
    await (await call('/user/organizations?per_page=10', { cache: 3600 })).json()
  );
  for (const org of Array.isArray(orgs) ? orgs : []) {
    if (!org?.id) continue;
    const q = want && !/^[0-9a-f]{24}$/u.test(want) ? `&q=${encodeURIComponent(want)}` : '';
    const res = await call(
      `/organizations/${encodeURIComponent(org.id)}/projects?per_page=100&sort=name&direction=asc${q}`,
      { cache: 3600 },
    );
    const projects = /** @type {any} */ (await res.json());
    const all = (Array.isArray(projects) ? projects : []).filter((p) => p && p.id);
    const hit = want
      ? (all.find((p) => p.id === want || String(p.name).toLowerCase() === want.toLowerCase()) ??
        all.find((p) => String(p.name).toLowerCase().includes(want.toLowerCase())))
      : all[0];
    if (hit) {
      found = { key, at: Date.now(), project: hit };
      return hit;
    }
  }
  return null;
}

async function loadSlow(project) {
  if (slow.key === project.id && Date.now() - slow.at < 1800000) return;
  slow = { key: project.id, at: Date.now(), buckets: [], stability: null };
  const id = encodeURIComponent(project.id);
  const [trend, stab] = await Promise.allSettled([
    call(`/projects/${id}/trends?buckets_count=28&${filter('event.since', '7d')}`, { cache: 600 }),
    call(`/projects/${id}/stability_trend`, { cache: 1800 }),
  ]);
  if (trend.status === 'fulfilled') {
    const data = /** @type {any} */ (await trend.value.json().catch(() => []));
    slow.buckets = (Array.isArray(data) ? data : []).filter((b) => b && 'events_count' in b);
  } else dash.log(why(trend.reason));
  if (stab.status === 'fulfilled') {
    slow.stability = /** @type {any} */ (await stab.value.json().catch(() => null));
  } else dash.log(why(stab.reason));
}

async function loadErrors(project) {
  const sort = SORTS[String(dash.props.sort)] ?? 'last_seen';
  const res = await call(
    `/projects/${encodeURIComponent(project.id)}/errors?${filter('error.status', tab)}&sort=${sort}&direction=desc&per_page=30&histogram=two_week`,
  );
  const data = /** @type {any} */ (await res.json());
  errors = (Array.isArray(data) ? data : []).filter((e) => e && e.id);
  total = Number(res.headers['x-total-count']) || errors.length;
}

function drawChart() {
  const chart = document.getElementById('chart');
  const counts = slow.buckets.map((b) => Number(b.events_count) || 0);
  const sum = counts.reduce((a, b) => a + b, 0);
  document.getElementById('week').textContent = slow.buckets.length ? num(sum) : '';
  if (counts.length === 0) return chart.replaceChildren();
  const max = Math.max(1, ...counts);
  const w = 280 / counts.length;
  const peak = counts.indexOf(max);
  chart.replaceChildren(
    ...counts.map((c, i) => {
      const h = Math.max(c ? 2 : 0.5, (c / max) * 56);
      const rect = svg('rect', { x: i * w + 1, y: 60 - h, width: Math.max(1, w - 2), height: h });
      if (i === peak && c > 0) rect.setAttribute('class', 'peak');
      const tip = svg('title', {});
      const from = new Date(Date.parse(String(slow.buckets[i].from ?? '')));
      tip.textContent = `${Number.isNaN(from.getTime()) ? '' : `${from.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}: `}${num(c)} events`;
      rect.append(tip);
      return rect;
    }),
  );
}

function drawStability(project) {
  const points = Array.isArray(slow.stability?.timeline_points)
    ? slow.stability.timeline_points
    : [];
  const byUser = project.stability_target_type === 'user';
  const values = points
    .map((p) => {
      const all = Number(byUser ? p?.users_seen : p?.total_sessions_count);
      const bad = Number(byUser ? p?.users_with_unhandled : p?.unhandled_sessions_count);
      return all > 0 && Number.isFinite(bad) ? 1 - bad / all : null;
    })
    .filter((v) => v !== null);
  const stab = document.getElementById('stab');
  const line = document.getElementById('stab-line');
  const target = Number(project.target_stability?.value);
  const critical = Number(project.critical_stability?.value);
  if (values.length === 0) {
    stab.textContent = 'No data';
    stab.dataset.tone = '';
    document.getElementById('stab-note').textContent = 'Needs session tracking';
    return line.replaceChildren();
  }
  const last = values[values.length - 1];
  stab.textContent = pct(last);
  stab.dataset.tone =
    Number.isFinite(critical) && last < critical
      ? 'bad'
      : Number.isFinite(target) && last < target
        ? 'warn'
        : 'ok';
  document.getElementById('stab-note').textContent = [
    byUser ? 'users' : 'sessions',
    Number.isFinite(target) ? `target ${pct(target)}` : '',
    String(slow.stability?.release_stage_name ?? ''),
  ]
    .filter(Boolean)
    .join(' · ');
  const lo = Math.min(...values, Number.isFinite(target) ? target : 1);
  const span = Math.max(0.0001, 1 - lo);
  const y = (v) => (2 + ((1 - v) / span) * 20).toFixed(2);
  const parts = [];
  if (Number.isFinite(target))
    parts.push(svg('line', { x1: 0, x2: 100, y1: y(target), y2: y(target) }));
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  parts.push(
    svg('polyline', { points: values.map((v, i) => `${(i * step).toFixed(2)},${y(v)}`).join(' ') }),
  );
  line.replaceChildren(...parts);
}

function spark(trend) {
  const counts = (Array.isArray(trend) ? trend : []).map((p) =>
    Array.isArray(p) ? Number(p[1]) || 0 : 0,
  );
  const node = svg('svg', { class: 'spark', viewBox: '0 0 100 24', preserveAspectRatio: 'none' });
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `Daily events, last 14 days: ${counts.join(', ')}`);
  if (counts.length < 2) return node;
  const max = Math.max(1, ...counts);
  const step = 100 / (counts.length - 1);
  node.append(
    svg('polyline', {
      points: counts
        .map((c, i) => `${(i * step).toFixed(2)},${(22 - (c / max) * 20).toFixed(2)}`)
        .join(' '),
    }),
  );
  return node;
}

async function act(project, e, op, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of list.querySelectorAll('button.act'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = op === 'fix' ? 'Click again to fix' : 'Click again to ignore';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await call(`/projects/${encodeURIComponent(project.id)}/errors/${encodeURIComponent(e.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: op }),
    });
    errors = errors.filter((x) => x.id !== e.id);
    total = Math.max(0, total - 1);
    note.textContent = `${op === 'fix' ? 'Marked fixed' : 'Ignored'}: ${String(e.error_class ?? 'error')}.`;
  } catch (err) {
    note.textContent = why(err);
  }
  render(project);
}

function rows(project) {
  if (errors.length === 0) return [el('li', 'msg', `No ${TAB_NAMES[tab]} errors.`)];
  const base = typeof project.html_url === 'string' ? project.html_url : '';
  return errors.map((e) => {
    const li = el('li');
    const dot = el('span', 'dot');
    const severity = String(e.overridden_severity ?? e.severity ?? e.original_severity ?? '');
    dot.dataset.tone = TONES[severity] ?? 'off';
    dot.title = severity;
    const side = el('span', 'side');
    side.append(el('b', '', num(e.events)), ` ev · ${num(e.users)} users`);
    li.append(dot, el('span', 'name', String(e.error_class ?? 'Error')), side);
    const where = [String(e.message ?? ''), String(e.context ?? '')].filter(Boolean).join(' · ');
    li.append(el('span', 'sub', where || 'No message'));
    const when = [
      e.last_seen ? `last seen ${ago(e.last_seen)}` : '',
      e.first_seen ? `first ${ago(e.first_seen)}` : '',
      (Array.isArray(e.release_stages) ? e.release_stages.map(String) : []).join(', '),
    ];
    li.append(el('span', 'sub', when.filter(Boolean).join(' · ')));
    const row = el('span', 'sub row');
    row.append(spark(e.trend));
    for (const [op, label] of [
      ['fix', 'Fix'],
      ['ignore', 'Ignore'],
    ]) {
      const b = el('button', 'act', label);
      b.type = 'button';
      b.addEventListener('click', () => act(project, e, op, b));
      row.append(b);
    }
    if (base.startsWith('https://')) {
      const open = el('button', 'act', 'Open');
      open.type = 'button';
      open.addEventListener('click', () =>
        dash.openLink(`${base}/errors/${encodeURIComponent(e.id)}`),
      );
      row.append(open);
    }
    li.append(row);
    return li;
  });
}

function render(project) {
  document.getElementById('title').textContent = String(project.name ?? 'BugSnag triage');
  const open = Number(project.open_error_count);
  const review = Number(project.for_review_error_count);
  document.getElementById('summary').textContent = [
    `${num(total)} ${TAB_NAMES[tab]}`,
    tab !== 'open' && Number.isFinite(open) ? `${num(open)} open` : '',
    tab !== 'for_review' && review > 0 ? `${num(review)} for review` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  drawChart();
  drawStability(project);
  list.replaceChildren(...rows(project));
}

let current = null;

async function load() {
  msg.hidden = true;
  try {
    const project = await findProject();
    current = project;
    if (!project) {
      list.replaceChildren();
      return show(
        dash.props.project
          ? `No BugSnag project matches "${String(dash.props.project)}".`
          : 'No BugSnag projects found for this token.',
      );
    }
    await Promise.all([loadErrors(project), loadSlow(project)]);
    render(project);
  } catch (err) {
    show(why(err));
  }
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'open';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    note.textContent = '';
    if (current) load();
  });

dash.refresh(600, load);
dash.onProps(load);
