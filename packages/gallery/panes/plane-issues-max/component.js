// A Plane Cloud project every 10 minutes: open work items with a state picker that saves to Plane,
// and the current cycle's progress by state group with days left and its open items.
const API = 'https://api.plane.so/api/v1/workspaces';
const AUTH = { 'x-api-key': '{{secrets.PLANE_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const PRIORITY = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const GROUPS = [
  ['completed', 'Done', '#3f5800'],
  ['started', 'In progress', '#c9f24d'],
  ['unstarted', 'To do', '#9aa3ae'],
  ['backlog', 'Backlog', '#d5d9df'],
  ['cancelled', 'Cancelled', '#f4a18f'],
];
const body = document.getElementById('body');
const title = document.getElementById('title');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'items';
let project = null;
let states = [];
let items = [];
let cycle = null;
let cycleIds = new Set();

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Plane answered ${err.status}; check the API key and workspace.`;
  if (err?.status === 404) return 'Plane has no such workspace or project for this key.';
  if (err?.status === 429) return 'Plane is limiting calls; trying again soon.';
  if (err?.status) return `Plane answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Plane API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Plane did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Plane (${code}).`
    : 'Plane sent an answer the pane could not read.';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('plane'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const results = (data) => (Array.isArray(data) ? data : (data?.results ?? []));
const slug = () =>
  String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '');

async function setup(ws) {
  const wanted = String(dash.props.project ?? '')
    .trim()
    .toUpperCase();
  if (project && project.ws === ws && project.wanted === wanted) return project;
  const all = results(await call(`/${ws}/projects/`));
  const p =
    all.find(
      (x) =>
        String(x.identifier).toUpperCase() === wanted || String(x.name).toUpperCase() === wanted,
    ) ?? (wanted ? null : all[0]);
  if (!p) throw Object.assign(new Error('none'), { status: 404 });
  states = results(await call(`/${ws}/projects/${p.id}/states/`)).sort(
    (a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0),
  );
  project = { ws, wanted, id: p.id, name: p.name || 'Project', identifier: p.identifier || '' };
  return project;
}

const groupOf = (i) =>
  i.state?.group ?? states.find((s) => s.id === (i.state?.id ?? i.state))?.group ?? 'backlog';
const isOpen = (i) => groupOf(i) !== 'completed' && groupOf(i) !== 'cancelled';
const today = () => new Date().toISOString().slice(0, 10);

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

async function move(item, stateId) {
  try {
    const updated = await call(`/${project.ws}/projects/${project.id}/work-items/${item.id}/`, {
      method: 'PATCH',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ state: stateId }),
    });
    const state = states.find((s) => s.id === stateId);
    items = items.map((i) =>
      i.id === item.id ? { ...i, ...updated, state: state ?? updated.state } : i,
    );
    say(
      `${project.identifier}-${item.sequence_id ?? ''} moved to ${state?.name ?? 'a new state'}.`,
    );
  } catch (err) {
    say(problem(err));
  }
  render();
}

function row(i) {
  const li = el('li');
  li.append(
    el('span', 'name', i.name || 'Untitled'),
    el('span', 'side', i.sequence_id ? `${project.identifier}-${i.sequence_id}` : ''),
  );
  const meta = el('span', 'meta');
  const select = /** @type {HTMLSelectElement} */ (el('select'));
  select.setAttribute('aria-label', `State of ${i.name ?? 'work item'}`);
  const current = i.state?.id ?? i.state;
  for (const s of states) {
    const o = /** @type {HTMLOptionElement} */ (el('option', '', s.name));
    o.value = s.id;
    o.selected = s.id === current;
    select.append(o);
  }
  select.addEventListener('change', () => void move(i, select.value));
  meta.append(select);
  if (i.priority === 'urgent' || i.priority === 'high')
    meta.append(el('span', 'chip hot', i.priority === 'urgent' ? 'Urgent' : 'High'));
  if (typeof i.target_date === 'string' && i.target_date)
    meta.append(
      el(
        'span',
        i.target_date.slice(0, 10) < today() ? 'chip hot' : 'chip',
        `Due ${new Date(`${i.target_date.slice(0, 10)}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
      ),
    );
  if (cycleIds.has(i.id)) meta.append(el('span', 'chip lime', 'In cycle'));
  li.append(meta);
  return li;
}

function itemsView() {
  const open = items.filter(isOpen);
  const rank = (i) => PRIORITY[i.priority] ?? 4;
  const target = (i) => (typeof i.target_date === 'string' ? i.target_date : '9999-12-31');
  open.sort((a, b) => rank(a) - rank(b) || target(a).localeCompare(target(b)));
  if (open.length === 0) return [el('p', 'empty', 'No open work items in this project.')];
  const ol = el('ol');
  ol.append(...open.map(row));
  return [ol];
}

function cycleView() {
  if (!cycle) return [el('p', 'empty', 'This project has no cycle running now.')];
  const inCycle = items.filter((i) => cycleIds.has(i.id));
  const counts = new Map(GROUPS.map(([g]) => [g, 0]));
  for (const i of inCycle) counts.set(groupOf(i), (counts.get(groupOf(i)) ?? 0) + 1);
  const total = inCycle.length;
  const done = counts.get('completed') ?? 0;
  const end = typeof cycle.end_date === 'string' ? new Date(cycle.end_date) : null;
  const left = end ? Math.ceil((end.getTime() - Date.now()) / 86_400_000) : null;
  const stats = el('div', 'stats');
  const stat = (value, label) => {
    const box = el('div', 'stat');
    box.append(el('strong', '', value), el('span', '', label));
    return box;
  };
  stats.append(
    stat(total ? `${Math.round((done / total) * 100)}%` : '–', `${done} of ${total} done`),
    stat(left === null ? '–' : String(Math.max(0, left)), left === 1 ? 'day left' : 'days left'),
    stat(String(total - done - (counts.get('cancelled') ?? 0)), 'still open'),
  );
  const width = 320;
  const bar = svg('svg', {
    viewBox: `0 0 ${width} 18`,
    role: 'img',
    'aria-label': `Cycle ${cycle.name ?? ''}: ${GROUPS.map(([g, n]) => `${n} ${counts.get(g)}`).join(', ')}`,
  });
  let x = 0;
  for (const [g, , color] of GROUPS) {
    const w = total ? ((counts.get(g) ?? 0) / total) * width : 0;
    if (w <= 0) continue;
    const r = svg('rect', { x, y: 0, width: w, height: 18 });
    r.setAttribute('fill', color);
    bar.append(r);
    x += w;
  }
  if (total === 0) bar.append(svg('rect', { x: 0, y: 0, width, height: 18, class: 'track' }));
  const legend = el('div', 'legend');
  for (const [g, name, color] of GROUPS) {
    if (!counts.get(g)) continue;
    const k = el('span', '', `${name} ${counts.get(g)}`);
    k.style.setProperty('--key', color);
    legend.append(k);
  }
  const range = [cycle.start_date, cycle.end_date]
    .filter((d) => typeof d === 'string')
    .map((d) => new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short' }))
    .join(' – ');
  const open = inCycle.filter(isOpen);
  const ol = el('ol');
  ol.append(...open.map(row));
  return [
    el('h3', '', `${cycle.name || 'Current cycle'}${range ? ` · ${range}` : ''}`),
    stats,
    bar,
    legend,
    el('h3', '', `Open in this cycle · ${open.length}`),
    open.length ? ol : el('p', 'empty', 'Everything in this cycle is done.'),
  ];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  title.textContent = project ? `${project.name} · ${items.filter(isOpen).length} open` : 'Plane';
  body.replaceChildren(...(view === 'cycle' ? cycleView() : itemsView()));
}

async function load() {
  const ws = slug();
  if (ws === '') {
    body.replaceChildren();
    return say('Add your Plane workspace slug in settings (the part after app.plane.so/).');
  }
  try {
    const p = await setup(ws);
    const base = `/${ws}/projects/${p.id}`;
    items = results(
      await call(`${base}/work-items/?expand=state&per_page=100&order_by=-updated_at`),
    );
    cycle = results(await call(`${base}/cycles/?cycle_view=current`))[0] ?? null;
    cycleIds = new Set();
    if (cycle) {
      const links = results(await call(`${base}/cycles/${cycle.id}/cycle-issues/?per_page=100`));
      for (const link of links) {
        if (typeof link.issue === 'string') cycleIds.add(link.issue);
        else if (link.name && link.id) {
          cycleIds.add(link.id);
          if (!items.some((i) => i.id === link.id)) items.push(link);
        }
      }
    }
    say('');
    render();
  } catch (err) {
    project = null;
    dash.log('Plane call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'items';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
