// Lists your Todoist tasks for today and the overdue ones every 5 minutes, overdue first, then
// by priority and time, with their labels.
const list = document.getElementById('list');
const count = document.getElementById('count');
const overdue = document.getElementById('overdue');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Todoist API token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Todoist did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Todoist (${code}).`
    : 'Todoist sent an answer the pane could not read.';
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Todoist's due.date is "YYYY-MM-DD", or a date-time (floating, or UTC with a Z). */
function due(task) {
  const date = typeof task.due?.date === 'string' ? task.due.date : '';
  if (date === '') return { day: '9999-12-31', time: null };
  const time = date.length > 10 ? new Date(date) : null;
  return { day: time && !Number.isNaN(time.getTime()) ? dayKey(time) : date.slice(0, 10), time };
}

function whenText(info, today) {
  const clock = info.time
    ? info.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';
  if (info.day === '9999-12-31') return 'No date';
  if (info.day < today) {
    const d = new Date(`${info.day}T12:00:00`);
    return `Overdue · ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
  }
  if (info.day === today) return clock || 'Today';
  const d = new Date(`${info.day}T12:00:00`);
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock}`.trim();
}

async function load() {
  const filter = String(dash.props.filter ?? '').trim() || 'today | overdue';
  try {
    const res = await dash.fetch(
      `https://api.todoist.com/api/v1/tasks/filter?query=${encodeURIComponent(filter)}&limit=200`,
      { headers: { authorization: 'Bearer {{secrets.TODOIST_TOKEN}}' } },
    );
    if (!res.ok) {
      say(
        res.status === 401 || res.status === 403
          ? `Todoist answered ${res.status}; check the token.`
          : `Todoist answered ${res.status}.`,
      );
      return;
    }
    /** @type {{ results: { id: string, content: string, priority: number, labels: string[], due: { date: string } | null }[] }} */
    const body = /** @type {any} */ (/** @type {any} */ (await res.json()));
    const today = dayKey(new Date());
    const tasks = (body.results ?? []).map((t) => ({ ...t, info: due(t) }));
    tasks.sort(
      (a, b) =>
        Number(b.info.day < today) - Number(a.info.day < today) ||
        (b.priority ?? 1) - (a.priority ?? 1) ||
        (a.info.time?.getTime() ?? Infinity) - (b.info.time?.getTime() ?? Infinity) ||
        a.info.day.localeCompare(b.info.day),
    );
    const late = tasks.filter((t) => t.info.day < today).length;
    count.textContent = `${filter === 'today | overdue' ? 'Today' : filter} · ${tasks.length}`;
    overdue.textContent = late > 0 ? `${late} overdue` : '';
    say(tasks.length === 0 ? 'Nothing due. Enjoy the day.' : '');
    list.replaceChildren(
      ...tasks.map((t) => {
        const li = document.createElement('li');
        const flag = document.createElement('span');
        flag.className = `flag p${t.priority ?? 1}`;
        flag.title = `Priority ${5 - (t.priority ?? 1)}`;
        const content = document.createElement('span');
        content.dataset.dashPrivate = '';
        content.className = 'content';
        content.textContent = t.content ?? '';
        const when = document.createElement('span');
        when.className = t.info.day < today ? 'when late' : 'when';
        when.textContent = whenText(t.info, today);
        li.append(flag, content, when);
        if (Array.isArray(t.labels) && t.labels.length > 0) {
          const labels = document.createElement('span');
          labels.dataset.dashPrivate = '';
          labels.className = 'labels';
          labels.textContent = t.labels.map((l) => `@${l}`).join(' ');
          li.append(labels);
        }
        return li;
      }),
    );
  } catch (err) {
    dash.log('Todoist call failed:', err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
