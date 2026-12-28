// Your Shortcut stories with a state menu on each (PUT /stories/{id}), and the current iteration's
// progress: points and stories done, time gone, and what is next. Stories reload every 5 minutes,
// iterations every 15, the workflow states every hour.
const API = 'https://api.app.shortcut.com/api/v3';
const HEADERS = { 'shortcut-token': '{{secrets.SHORTCUT_TOKEN}}' };
const TYPES = { feature: 'info', bug: 'bad', chore: '' };
const DAY = 86_400_000;

const msg = document.getElementById('msg');
const count = document.getElementById('count');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let me = null;
let workflows = [];
let states = new Map();
let statesAt = 0;
let iterations = [];
let iterationsAt = 0;
let stories = [];
let tab = 'stories';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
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

function meter(share, lime, label) {
  const m = el('span', 'meter');
  m.setAttribute('role', 'progressbar');
  m.setAttribute('aria-label', label);
  m.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  const fill = el('span', lime ? 'lime' : '');
  fill.style.width = `${(Math.min(Math.max(share, 0), 1) * 100).toFixed(1)}%`;
  m.append(fill);
  return m;
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: init.body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Shortcut did not accept the API token. Check it in settings.');
  if (res.status === 429) throw new Error('Shortcut is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Shortcut answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function why(err) {
  dash.log('Shortcut call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Shortcut API token in settings.';
  return err.code ? `Could not reach Shortcut (${String(err.code)}).` : String(err.message);
}

async function move(story, stateId, select) {
  select.disabled = true;
  try {
    const updated = await call(`/stories/${encodeURIComponent(String(story.id))}`, {
      method: 'PUT',
      body: JSON.stringify({ workflow_state_id: Number(stateId) }),
    });
    story.workflow_state_id = updated?.workflow_state_id ?? Number(stateId);
    show(
      `Moved sc-${String(story.id)} to ${String(states.get(story.workflow_state_id)?.name ?? 'the new state')}.`,
    );
    render();
  } catch (err) {
    select.disabled = false;
    select.value = String(story.workflow_state_id ?? '');
    show(why(err));
  }
}

function storyRow(s) {
  const li = el('li');
  const state = states.get(s.workflow_state_id);
  const dot = el('span', 'dot');
  if (state?.type === 'started') dot.style.background = '#c9f24d';
  if (state?.type === 'done') dot.style.background = '#1a1c1f';
  const name = el('span', 'name');
  const type = String(s.story_type ?? '');
  const chip = el('span', 'chip', type || 'story');
  if (TYPES[type]) chip.dataset.tone = TYPES[type];
  name.append(chip, String(s.name ?? ''));
  const flow = workflows.find((w) => w.id === s.workflow_id);
  const options = [...(flow?.states ?? [])]
    .filter(Boolean)
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const select = el('select');
  select.setAttribute('aria-label', `State of sc-${String(s.id ?? '')}`);
  select.append(
    ...(options.length ? options : [state ?? { id: '', name: '' }]).map((o) =>
      option(String(o.name ?? ''), String(o.id ?? '')),
    ),
  );
  select.value = String(s.workflow_state_id ?? '');
  select.disabled = options.length === 0;
  select.addEventListener('change', () => void move(s, select.value, select));
  const bits = [`sc-${String(s.id ?? '')}`];
  if (Number.isFinite(s.estimate)) bits.push(`${s.estimate} pt`);
  const it = iterations.find((i) => i.id === s.iteration_id);
  if (it) bits.push(String(it.name ?? ''));
  const sub = el('span', 'sub', bits.join(' · '));
  const deadline = s.deadline ? Date.parse(s.deadline) : Number.NaN;
  if (Number.isFinite(deadline))
    sub.append(
      el('span', deadline < Date.now() ? 'late' : '', ` · due ${dayFormat.format(deadline)}`),
    );
  li.append(dot, name, select, sub);
  return li;
}

function renderStories() {
  const view = document.getElementById('view-stories');
  const pos = (s) => Number(states.get(s.workflow_state_id)?.position) || 0;
  const groups = [
    ['In progress', stories.filter((s) => states.get(s.workflow_state_id)?.type === 'started')],
    [
      'To do',
      stories.filter(
        (s) =>
          states.get(s.workflow_state_id)?.type !== 'started' &&
          states.get(s.workflow_state_id)?.type !== 'done',
      ),
    ],
    ['Just done', stories.filter((s) => states.get(s.workflow_state_id)?.type === 'done')],
  ].filter(([, l]) => l.length > 0);
  if (groups.length === 0)
    return view.replaceChildren(el('p', 'msg', 'No open stories are assigned to you.'));
  view.replaceChildren(
    ...groups.map(([label, l]) => {
      const section = el('section');
      const ul = el('ul');
      ul.append(...[...l].sort((a, b) => pos(b) - pos(a)).map(storyRow));
      section.append(el('h3', '', `${String(label)} · ${l.length}`), ul);
      return section;
    }),
  );
}

function iterationBox(it, current) {
  const box = el('section', 'iteration');
  const st = it.stats ?? {};
  const start = Date.parse(`${String(it.start_date ?? '').slice(0, 10)}T00:00:00`);
  const end = Date.parse(`${String(it.end_date ?? '').slice(0, 10)}T23:59:59`);
  const head = el('div', 'head');
  head.append(el('span', 'name', String(it.name ?? 'Iteration')));
  const range =
    Number.isFinite(start) && Number.isFinite(end)
      ? `${dayFormat.format(start)} – ${dayFormat.format(end)}`
      : '';
  head.append(el('span', 'side', range));
  box.append(head);
  const points = Number(st.num_points) || 0;
  const pointsDone = Number(st.num_points_done) || 0;
  const done = Number(st.num_stories_done) || 0;
  const started = Number(st.num_stories_started) || 0;
  const todo = (Number(st.num_stories_unstarted) || 0) + (Number(st.num_stories_backlog) || 0);
  const mine = stories.filter((s) => s.iteration_id === it.id).length;
  if (!current) {
    const days = Math.ceil((start - Date.now()) / DAY);
    box.append(
      el(
        'p',
        'msg',
        `Starts ${Number.isFinite(days) ? `in ${Math.max(days, 0)} days` : 'soon'} · ${done + started + todo} stories, ${points} points planned · ${mine} yours`,
      ),
    );
    return box;
  }
  const elapsed =
    Number.isFinite(start) && Number.isFinite(end) ? (Date.now() - start) / (end - start) : 0;
  const left = Math.ceil((end - Date.now()) / DAY);
  const pointShare = points > 0 ? pointsDone / points : done / Math.max(done + started + todo, 1);
  const rows = el('div', 'meters');
  rows.append(
    el('span', 'label', 'Points'),
    meter(pointShare, true, 'Points done'),
    el('span', 'side', points > 0 ? `${pointsDone} / ${points}` : 'no estimates'),
    el('span', 'label', 'Time'),
    meter(elapsed, false, 'Time gone'),
    el('span', 'side', Number.isFinite(left) ? `${Math.max(left, 0)} days left` : ''),
  );
  const split = el('div', 'split');
  split.setAttribute('role', 'img');
  split.setAttribute('aria-label', `${done} done, ${started} in progress, ${todo} to do`);
  for (const [n, cls] of [
    [done, 'done'],
    [started, 'started'],
    [todo, 'todo'],
  ]) {
    const part = el('span', String(cls));
    part.style.flexGrow = String(n);
    part.style.flexBasis = '0';
    if (n === 0) part.hidden = true;
    split.append(part);
  }
  const ahead = pointShare - elapsed;
  const pace = el(
    'p',
    'msg',
    `${done} done · ${started} in progress · ${todo} to do · ${mine} yours. ${ahead >= -0.05 ? 'On pace.' : `Behind by about ${Math.round(-ahead * 100)}% of the work.`}`,
  );
  box.append(rows, split, pace);
  return box;
}

function renderIteration() {
  const view = document.getElementById('view-iteration');
  const current = iterations.filter((i) => i.status === 'started');
  const next = iterations
    .filter((i) => i.status === 'unstarted')
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))[0];
  const boxes = current.map((i) => iterationBox(i, true));
  if (next) {
    boxes.push(el('h3', '', 'Next up'));
    boxes.push(iterationBox(next, false));
  }
  view.replaceChildren(...(boxes.length ? boxes : [el('p', 'msg', 'No iteration is running.')]));
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-stories').hidden = tab !== 'stories';
  document.getElementById('view-iteration').hidden = tab !== 'iteration';
  count.textContent = `${stories.filter((s) => states.get(s.workflow_state_id)?.type !== 'done').length} open`;
  renderStories();
  renderIteration();
}

async function load() {
  msg.hidden = true;
  try {
    if (!me) me = await call('/member');
    if (Date.now() - statesAt > 3_600_000) {
      const list = await call('/workflows');
      workflows = (Array.isArray(list) ? list : []).filter(Boolean);
      states = new Map();
      for (const w of workflows) for (const st of w.states ?? []) if (st) states.set(st.id, st);
      statesAt = Date.now();
    }
    if (Date.now() - iterationsAt > 900_000) {
      const list = await call('/iterations');
      iterations = (Array.isArray(list) ? list : []).filter((i) => i && i.status !== 'done');
      iterationsAt = Date.now();
    }
    const list = await call('/stories/search', {
      method: 'POST',
      body: JSON.stringify({
        owner_ids: [me.id],
        archived: false,
        workflow_state_types: ['started', 'unstarted'],
      }),
    });
    stories = (Array.isArray(list) ? list : []).filter((s) => s && !s.archived);
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'stories';
    render();
  });

dash.refresh(300, load);
dash.onProps(load);
