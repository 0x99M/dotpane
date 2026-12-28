// Lists the active Wrike tasks you are responsible for every 5 minutes, the soonest due first.
// Your contact ID is looked up once and kept in dash.storage.
const HOSTS = ['www.wrike.com', 'app-eu.wrike.com', 'app-us2.wrike.com'];
const AUTH = { authorization: 'Bearer {{secrets.WRIKE_TOKEN}}' };
const list = document.getElementById('list');
const title = document.getElementById('title');
const note = document.getElementById('note');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Wrike answered ${err.status}; check the token and data centre.`;
  if (err?.status) return `Wrike answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Wrike token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Wrike did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Wrike (${code}).`
    : 'Wrike sent an answer the pane could not read.';
}

const host = () => (HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0]);

async function get(path) {
  const res = await dash.fetch(`https://${host()}/api/v4${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('wrike'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

/** Your Wrike contact ID, from /contacts?me=true the first time. */
async function me() {
  const key = `me:${host()}`;
  const stored = await dash.storage.get(key);
  if (typeof stored === 'string') return stored;
  const { data } = await get('/contacts?me=true');
  const id = data?.[0]?.id;
  if (typeof id !== 'string') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(key, id);
  return id;
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Wrike dates are "YYYY-MM-DDTHH:MM:SS" in the account's time zone; the day is enough. */
const dayOf = (value) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';

function dayText(day) {
  if (day === '') return '';
  if (day === today()) return 'Today';
  return new Date(`${day}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

async function load() {
  try {
    const id = await me();
    const query = new URLSearchParams({
      responsibles: JSON.stringify([id]),
      status: JSON.stringify(['Active']),
      sortField: 'DueDate',
      sortOrder: 'Asc',
      pageSize: '200',
    });
    const { data } = await get(`/tasks?${query}`);
    const tasks = Array.isArray(data) ? data : [];
    const due = (t) => dayOf(t.dates?.due) || '9999-12-31';
    tasks.sort((a, b) => due(a).localeCompare(due(b)));
    const now = today();
    const late = tasks.filter((t) => due(t) < now).length;
    title.textContent = `My Wrike tasks · ${tasks.length}`;
    note.textContent = late > 0 ? `${late} late` : '';
    note.className = late > 0 ? 'late' : '';
    say(tasks.length === 0 ? 'Nothing active is assigned to you.' : '');
    list.replaceChildren(
      ...tasks.map((t) => {
        const li = document.createElement('li');
        const day = dayOf(t.dates?.due);
        const side = chip(
          day ? dayText(day) : 'No due date',
          day && day < now ? 'side late' : 'side',
        );
        const meta = chip('', 'meta');
        if (t.importance === 'High') meta.append(chip('High', 'chip hot'));
        else if (t.importance === 'Low') meta.append(chip('Low'));
        if (t.dates?.type === 'Milestone') meta.append(chip('Milestone', 'chip lime'));
        const start = dayOf(t.dates?.start);
        if (start && start !== day) meta.append(chip(`Starts ${dayText(start)}`));
        const minutes = Number(t.dates?.duration);
        if (Number.isFinite(minutes) && minutes > 0)
          meta.append(chip(`${Math.max(1, Math.round(minutes / 60))}h planned`));
        const name = chip(t.title || 'Untitled task', 'name');
        name.dataset.dashPrivate = '';
        li.append(name, side, meta);
        return li;
      }),
    );
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove(`me:${host()}`);
    dash.log('Wrike call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
