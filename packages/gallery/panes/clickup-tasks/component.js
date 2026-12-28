// Lists the open ClickUp tasks assigned to you every 5 minutes, the soonest due first. Your user
// and workspace IDs are looked up once and kept in dash.storage.
const API = 'https://api.clickup.com/api/v2';
const AUTH = { authorization: '{{secrets.CLICKUP_TOKEN}}' };
const list = document.getElementById('list');
const count = document.getElementById('count');
const late = document.getElementById('late');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

const statusText = (status) =>
  status === 401 ? 'ClickUp answered 401; check the token.' : `ClickUp answered ${status}.`;

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your ClickUp token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'ClickUp did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach ClickUp (${code}).`
    : 'ClickUp sent an answer the pane could not read.';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('clickup'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const storeKey = () =>
  `ids:${String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase()}`;

/** Your user ID and the workspace ("team" in the API) named in settings, or the first. */
async function ids() {
  const stored = /** @type {any} */ (await dash.storage.get(storeKey()));
  if (stored && typeof stored.team === 'string') return stored;
  const name = String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase();
  const { user } = await get('/user');
  const { teams } = await get('/team');
  const team = (teams ?? []).find((t) => String(t.name).toLowerCase() === name) ?? teams?.[0];
  if (!team || !user) throw Object.assign(new Error('none'), { status: 404 });
  const value = { user: String(user.id), team: String(team.id) };
  await dash.storage.set(storeKey(), value);
  return value;
}

async function load() {
  try {
    const { user, team } = await ids();
    const { tasks } = await get(
      `/team/${team}/task?assignees[]=${encodeURIComponent(user)}&subtasks=true&include_closed=false&order_by=due_date`,
    );
    const rows = (tasks ?? []).filter(
      (t) => t.status?.type !== 'closed' && t.status?.type !== 'done',
    );
    const dueOf = (t) => (t.due_date ? Number(t.due_date) : Infinity);
    rows.sort((a, b) => dueOf(a) - dueOf(b));
    const now = Date.now();
    const overdue = rows.filter((t) => dueOf(t) < now).length;
    count.textContent = `My tasks · ${rows.length}${rows.length >= 100 ? '+' : ''}`;
    late.textContent = overdue > 0 ? `${overdue} overdue` : '';
    say(rows.length === 0 ? 'Nothing assigned to you is open.' : '');
    list.replaceChildren(
      ...rows.map((t) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.dataset.dashPrivate = '';
        name.className = 'name';
        name.textContent = t.name ?? '';
        const due = document.createElement('span');
        const time = dueOf(t);
        due.className = time < now ? 'due late' : 'due';
        due.textContent = Number.isFinite(time)
          ? new Date(time).toLocaleDateString([], {
              day: 'numeric',
              month: 'short',
            })
          : '';
        const meta = document.createElement('span');
        meta.className = 'meta';
        const status = document.createElement('span');
        status.className = 'status';
        if (typeof t.status?.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(t.status.color))
          status.style.color = t.status.color;
        const label = document.createElement('span');
        label.textContent = t.status?.status ?? '';
        status.append(label);
        const where = document.createElement('span');
        where.dataset.dashPrivate = '';
        where.className = 'where';
        where.textContent = [
          t.list?.name,
          t.priority?.priority ? `${t.priority.priority} priority` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        meta.append(status, where);
        li.append(name, due, meta);
        return li;
      }),
    );
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove(storeKey());
    dash.log('ClickUp call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
