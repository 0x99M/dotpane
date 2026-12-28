// Today's Harvest hours every 5 minutes: the total against a daily target, the running timer
// (ticking locally between reads) and each entry with its project, task and notes.
const API = 'https://api.harvestapp.com/v2';
const HEADERS = {
  authorization: 'Bearer {{secrets.HARVEST_TOKEN}}',
  'harvest-account-id': '{{secrets.HARVEST_ACCOUNT_ID}}',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const total = document.getElementById('total');
const target = document.getElementById('target');
const fill = document.getElementById('fill');
const bar = document.getElementById('bar');

let me = null;
let entries = [];
let readAt = 0;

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

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const hm = (hours) => {
  const min = Math.max(Math.round((Number(hours) || 0) * 60), 0);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Hours of an entry, plus the time since the last read while its timer runs. */
const hoursOf = (e) =>
  (Number(e.hours) || 0) + (e.is_running ? (Date.now() - readAt) / 3_600_000 : 0);

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (res.status === 401 || res.status === 403)
    throw new Error('Harvest did not accept the token or account ID. Check them in settings.');
  if (res.status === 429) throw new Error('Harvest is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Harvest answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function paint() {
  const goal = Math.max(Number(dash.props.targetHours) || 8, 0.5);
  const sum = entries.reduce((s, e) => s + hoursOf(e), 0);
  total.textContent = hm(sum);
  target.textContent = `of ${hm(goal)} today`;
  fill.style.width = `${(Math.min(sum / goal, 1) * 100).toFixed(1)}%`;
  bar.setAttribute('aria-valuenow', String(Math.round((sum / goal) * 100)));
  for (const li of list.children) {
    const e = entries[Number(/** @type {HTMLElement} */ (li).dataset.i)];
    const side = li.querySelector('.side');
    if (e && side) side.textContent = hm(hoursOf(e));
  }
}

async function load() {
  msg.hidden = true;
  try {
    if (!me) me = await get('/users/me');
    const day = today();
    const data = await get(
      `/time_entries?user_id=${encodeURIComponent(String(me.id))}&from=${day}&to=${day}&per_page=100`,
    );
    readAt = Date.now();
    entries = (Array.isArray(data.time_entries) ? data.time_entries : []).filter(Boolean);
    list.replaceChildren(
      ...entries.map((e, i) => {
        const li = el('li');
        li.dataset.i = String(i);
        const dot = el('span', 'dot');
        if (e.is_running) dot.classList.add('running');
        const project = String(e.project?.name ?? 'Project');
        const client = e.client?.name ? ` · ${String(e.client.name)}` : '';
        li.append(
          dot,
          priv(el('span', 'name', `${project}${client}`)),
          el('span', 'side'),
          priv(
            el(
              'span',
              'sub',
              [e.is_running ? 'Running' : '', String(e.task?.name ?? ''), String(e.notes ?? '')]
                .filter(Boolean)
                .join(' · '),
            ),
          ),
        );
        return li;
      }),
    );
    paint();
    if (entries.length === 0) show('No time tracked yet today.');
  } catch (err) {
    dash.log('Harvest call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Harvest token and account ID in settings.');
    show(err.code ? `Could not reach Harvest (${String(err.code)}).` : String(err.message));
  }
}

setInterval(() => {
  if (entries.some((e) => e.is_running)) paint();
}, 30_000);
dash.refresh(300, load);
dash.onProps(load);
