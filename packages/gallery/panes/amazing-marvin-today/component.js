// Your Amazing Marvin tasks for today every 5 minutes: open ones first, with stars, due dates and
// time estimates, and how much of the day's plan is already done.
const API = 'https://serv.amazingmarvin.com/api';
const AUTH = { 'x-api-token': '{{secrets.MARVIN_TOKEN}}' };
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
    return `Marvin answered ${err.status}; check the API token.`;
  if (err?.status) return `Marvin answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Marvin API token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Marvin did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Marvin (${code}).`
    : 'Marvin sent an answer the pane could not read.';
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function duration(ms) {
  const min = Math.round(Number(ms) / 60000);
  if (!Number.isFinite(min) || min <= 0) return '';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60 ? ` ${pad(min % 60)}m` : ''}`;
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

async function load() {
  const day = today();
  try {
    const res = await dash.fetch(`${API}/todayItems?date=${day}`, { headers: AUTH });
    if (!res.ok) throw Object.assign(new Error('marvin'), { status: res.status });
    const items = /** @type {any} */ (await res.json());
    const tasks = (Array.isArray(items) ? items : []).filter(
      (t) => t.db !== 'Categories' && t.type !== 'project',
    );
    tasks.sort(
      (a, b) =>
        Number(!!a.done) - Number(!!b.done) ||
        (Number(b.isStarred) || 0) - (Number(a.isStarred) || 0) ||
        (Number(a.rank) || 0) - (Number(b.rank) || 0),
    );
    const done = tasks.filter((t) => t.done).length;
    const left = tasks
      .filter((t) => !t.done)
      .reduce((sum, t) => sum + (Number(t.timeEstimate) || 0), 0);
    title.textContent = `Today · ${done} of ${tasks.length} done`;
    note.textContent = duration(left) ? `${duration(left)} left` : '';
    say(tasks.length === 0 ? 'Nothing planned for today.' : '');
    list.replaceChildren(
      ...tasks.map((t) => {
        const li = document.createElement('li');
        if (t.done) li.className = 'done';
        const star = Number(t.isStarred) > 0 ? '★ ' : '';
        const meta = chip('', 'meta');
        if (typeof t.dueDate === 'string' && t.dueDate) {
          const late = t.dueDate < day && !t.done;
          const label =
            t.dueDate === day
              ? 'Due today'
              : `Due ${new Date(`${t.dueDate}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
          meta.append(chip(label, late ? 'chip hot' : 'chip'));
        }
        if (Number(t.isFrogged) > 0) meta.append(chip('Eat the frog', 'chip lime'));
        if (typeof t.note === 'string' && t.note.trim())
          meta.append(priv(chip(t.note.trim().split('\n')[0])));
        li.append(
          priv(chip(`${star}${t.title || 'Untitled'}`, 'name')),
          chip(t.done ? 'Done' : duration(t.timeEstimate), 'side'),
          meta,
        );
        return li;
      }),
    );
  } catch (err) {
    dash.log('Marvin call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
