// Your upcoming Motion tasks every 5 minutes, in the order Motion scheduled them, with priority,
// project and deadline. Your user ID is looked up once and kept in dash.storage.
const API = 'https://api.usemotion.com/v1';
const AUTH = { 'x-api-key': '{{secrets.MOTION_KEY}}' };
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
    return `Motion answered ${err.status}; check the API key.`;
  if (err?.status === 429) return 'Motion is limiting calls; trying again soon.';
  if (err?.status) return `Motion answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Motion API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Motion did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Motion (${code}).`
    : 'Motion sent an answer the pane could not read.';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('motion'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function me() {
  const stored = await dash.storage.get('me');
  if (typeof stored === 'string') return stored;
  const user = await get('/users/me');
  if (typeof user?.id !== 'string') throw Object.assign(new Error('none'), { status: 404 });
  await dash.storage.set('me', user.id);
  return user.id;
}

const time = (v) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : Infinity;
};

function when(ms) {
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return clock;
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock}`;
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
    const data = await get(`/tasks?assigneeId=${encodeURIComponent(id)}`);
    const tasks = (data.tasks ?? []).filter((t) => !t.completed && !t.status?.isResolvedStatus);
    tasks.sort(
      (a, b) =>
        time(a.scheduledStart) - time(b.scheduledStart) || time(a.dueDate) - time(b.dueDate),
    );
    const now = Date.now();
    const late = tasks.filter((t) => time(t.dueDate) < now || t.schedulingIssue).length;
    title.textContent = `Motion · ${tasks.length} open`;
    note.textContent = late > 0 ? `${late} at risk` : '';
    note.className = late > 0 ? 'late' : '';
    say(tasks.length === 0 ? 'Nothing open is assigned to you.' : '');
    list.replaceChildren(
      ...tasks.map((t) => {
        const li = document.createElement('li');
        const start = time(t.scheduledStart);
        const due = time(t.dueDate);
        const side = chip(
          Number.isFinite(start) ? when(start) : 'Not scheduled',
          due < now ? 'side late' : 'side',
        );
        const meta = chip('', 'meta');
        if (t.priority === 'ASAP' || t.priority === 'HIGH')
          meta.append(chip(t.priority === 'ASAP' ? 'ASAP' : 'High', 'chip hot'));
        if (t.project?.name) meta.append(chip(t.project.name));
        if (Number(t.duration) > 0) meta.append(chip(`${t.duration} min`));
        if (Number.isFinite(due))
          meta.append(
            chip(
              `${t.deadlineType === 'HARD' ? 'Deadline' : 'Due'} ${new Date(due).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
              due < now ? 'chip hot' : 'chip',
            ),
          );
        if (t.schedulingIssue) meta.append(chip('Cannot fit before due', 'chip hot'));
        li.append(chip(t.name || 'Untitled task', 'name'), side, meta);
        return li;
      }),
    );
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) await dash.storage.remove('me');
    dash.log('Motion call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
