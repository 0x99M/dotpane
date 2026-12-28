// Lists your incomplete Asana tasks every 5 minutes, the soonest due first. The workspace is
// looked up once and kept in dash.storage.
const API = 'https://app.asana.com/api/1.0';
const AUTH = {
  authorization: 'Bearer {{secrets.ASANA_TOKEN}}',
  accept: 'application/json',
};
const list = document.getElementById('list');
const count = document.getElementById('count');
const late = document.getElementById('late');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Asana token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Asana did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Asana (${code}).`
    : 'Asana sent an answer the pane could not read.';
}

const statusText = (status) =>
  status === 401 ? 'Asana answered 401; check the token.' : `Asana answered ${status}.`;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('asana'), { status: res.status });
  return /** @type {any} */ (/** @type {any} */ (await res.json())).data;
}

/** The workspace's gid: the one named in settings, or the first. */
async function workspace() {
  const name = String(dash.props.workspace ?? '').trim();
  const key = `workspace:${name.toLowerCase()}`;
  const stored = /** @type {any} */ (await dash.storage.get(key));
  if (typeof stored === 'string') return stored;
  const me = await get('/users/me?opt_fields=workspaces.name');
  const all = me?.workspaces ?? [];
  const found = all.find((w) => String(w.name).toLowerCase() === name.toLowerCase()) ?? all[0];
  if (!found) throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set(key, found.gid);
  return found.gid;
}

function due(task) {
  if (typeof task.due_at === 'string') {
    const d = new Date(task.due_at);
    return {
      day: dayKey(d),
      time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  }
  return { day: typeof task.due_on === 'string' ? task.due_on : '', time: '' };
}

function dueLabel(info, today) {
  if (info.day === '') return { text: '', className: 'due' };
  if (info.day === today) return { text: info.time || 'Today', className: 'due today' };
  const d = new Date(`${info.day}T12:00:00`);
  const text = d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return { text, className: info.day < today ? 'due late' : 'due' };
}

async function load() {
  try {
    const gid = await workspace();
    const fields = 'name,due_on,due_at,projects.name';
    const tasks = await get(
      `/tasks?assignee=me&workspace=${gid}&completed_since=now&limit=100&opt_fields=${fields}`,
    );
    const today = dayKey(new Date());
    const rows = (tasks ?? []).map((t) => ({ ...t, info: due(t) }));
    rows.sort((a, b) => (a.info.day || '9999').localeCompare(b.info.day || '9999'));
    const overdue = rows.filter((t) => t.info.day !== '' && t.info.day < today).length;
    count.textContent = `My tasks · ${rows.length}${rows.length === 100 ? '+' : ''}`;
    late.textContent = overdue > 0 ? `${overdue} overdue` : '';
    say(rows.length === 0 ? 'No open tasks. Nice.' : '');
    list.replaceChildren(
      ...rows.map((t) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'name';
        name.dataset.dashPrivate = '';
        name.textContent = t.name ?? '';
        const when = document.createElement('span');
        const label = dueLabel(t.info, today);
        when.className = label.className;
        when.textContent = label.text;
        li.append(name, when);
        const projects = (t.projects ?? []).map((p) => p.name).filter(Boolean);
        if (projects.length > 0) {
          const project = document.createElement('span');
          project.className = 'project';
          project.dataset.dashPrivate = '';
          project.textContent = projects.join(' · ');
          li.append(project);
        }
        return li;
      }),
    );
  } catch (err) {
    if (err?.status === 404 || err?.status === 400)
      await dash.storage.remove(
        `workspace:${String(dash.props.workspace ?? '')
          .trim()
          .toLowerCase()}`,
      );
    dash.log('Asana call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
