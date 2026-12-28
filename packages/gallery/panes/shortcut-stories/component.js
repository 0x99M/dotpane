// Your open Shortcut stories every 5 minutes: in progress first, then to do, with type, state,
// estimate and deadline. Who you are is read once; the workflow states once an hour.
const API = 'https://api.app.shortcut.com/api/v3';
const HEADERS = { 'shortcut-token': '{{secrets.SHORTCUT_TOKEN}}' };
const TYPES = { feature: 'info', bug: 'bad', chore: '' };

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const count = document.getElementById('count');
const who = document.getElementById('who');
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let me = null;
let states = new Map();
let statesAt = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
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

function storyRow(s) {
  const state = states.get(s.workflow_state_id);
  const li = el('li');
  const dot = el('span', 'dot');
  if (state?.type === 'started') dot.style.background = '#c9f24d';
  const name = el('span', 'name');
  const type = String(s.story_type ?? '');
  const chip = el('span', 'chip', type || 'story');
  if (TYPES[type]) chip.dataset.tone = TYPES[type];
  name.append(chip, String(s.name ?? ''));
  const bits = [`sc-${String(s.id ?? '')}`];
  if (Number.isFinite(s.estimate)) bits.push(`${s.estimate} pt`);
  const sub = el('span', 'sub', bits.join(' · '));
  const deadline = s.deadline ? Date.parse(s.deadline) : Number.NaN;
  if (Number.isFinite(deadline)) {
    const due = el(
      'span',
      deadline < Date.now() ? 'late' : '',
      ` · due ${dayFormat.format(deadline)}`,
    );
    sub.append(due);
  }
  li.append(dot, name, el('span', 'side', String(state?.name ?? '')), sub);
  return li;
}

async function load() {
  msg.hidden = true;
  try {
    if (!me) me = await call('/member');
    if (Date.now() - statesAt > 3_600_000) {
      const workflows = await call('/workflows');
      states = new Map();
      for (const w of Array.isArray(workflows) ? workflows : [])
        for (const st of w?.states ?? []) if (st) states.set(st.id, st);
      statesAt = Date.now();
    }
    const stories = await call('/stories/search', {
      method: 'POST',
      body: JSON.stringify({
        owner_ids: [me.id],
        archived: false,
        workflow_state_types: ['started', 'unstarted'],
      }),
    });
    const list = (Array.isArray(stories) ? stories : []).filter((s) => s && !s.archived);
    who.textContent = me.mention_name ? `@${String(me.mention_name)}` : '';
    count.textContent = `${list.length} open`;
    const pos = (s) => Number(states.get(s.workflow_state_id)?.position) || 0;
    const started = list.filter((s) => states.get(s.workflow_state_id)?.type === 'started');
    const todo = list.filter((s) => !started.includes(s));
    const sections = [
      ['In progress', started],
      ['To do', todo],
    ]
      .filter(([, l]) => l.length > 0)
      .map(([label, l]) => {
        const section = el('section');
        const ul = el('ul');
        ul.append(
          ...[...l]
            .sort((a, b) => pos(b) - pos(a) || Date.parse(b.updated_at) - Date.parse(a.updated_at))
            .map(storyRow),
        );
        section.append(el('h3', '', `${String(label)} · ${l.length}`), ul);
        return section;
      });
    body.replaceChildren(...sections);
    if (list.length === 0) show('No open stories are assigned to you.');
  } catch (err) {
    dash.log('Shortcut call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Shortcut API token in settings.');
    show(err.code ? `Could not reach Shortcut (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
