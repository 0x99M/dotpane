// Your Habitica dailies due today and your open to-dos, every 5 minutes, with how many dailies
// are done. One call to the tasks API with your user ID and API token.
const API = 'https://habitica.com/api/v3';
const HEADERS = {
  'x-api-user': '{{secrets.HABITICA_USER_ID}}',
  'x-api-key': '{{secrets.HABITICA_API_TOKEN}}',
  'x-client': '{{secrets.HABITICA_USER_ID}}-Dotpane',
};

const body = document.getElementById('body');
const msg = document.getElementById('msg');
const summary = document.getElementById('summary');
const fill = document.getElementById('fill');
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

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

function row(task, sub) {
  const li = el('li');
  const box = el('span', task.completed ? 'box done' : 'box');
  box.setAttribute('aria-hidden', 'true');
  box.textContent = task.completed ? '✓' : '';
  const name = el('span', 'name', String(task.text ?? ''));
  name.dataset.dashPrivate = '';
  li.append(box, name, el('span', 'side', sub));
  if (task.completed) li.classList.add('done');
  return li;
}

function section(label, items) {
  const s = el('section');
  const ul = el('ul');
  ul.append(...items);
  s.append(el('h3', '', label), ul);
  return s;
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(`${API}/tasks/user`, { headers: HEADERS });
    if (res.status === 401 || res.status === 403)
      return show('Habitica did not accept the user ID and API token. Check them in settings.');
    if (res.status === 429) return show('Habitica is rate limiting. Try again in a minute.');
    if (!res.ok) return show(`Habitica answered ${res.status}.`);
    const data = /** @type {any} */ (await res.json());
    const tasks = (Array.isArray(data.data) ? data.data : []).filter(Boolean);
    const dailies = tasks.filter((t) => t.type === 'daily' && t.isDue);
    const todos = tasks.filter((t) => t.type === 'todo' && !t.completed);
    const done = dailies.filter((t) => t.completed).length;
    summary.textContent = `${done} of ${dailies.length} dailies done · ${todos.length} to-dos`;
    fill.style.width = `${((done / Math.max(dailies.length, 1)) * 100).toFixed(1)}%`;
    const parts = [];
    if (dailies.length > 0)
      parts.push(
        section(
          'Dailies',
          dailies.map((t) => row(t, Number(t.streak) > 0 ? `streak ${Number(t.streak)}` : '')),
        ),
      );
    if (todos.length > 0)
      parts.push(
        section(
          'To-dos',
          todos.map((t) => {
            const due = t.date ? Date.parse(t.date) : Number.NaN;
            return row(t, Number.isFinite(due) ? `due ${dayFormat.format(due)}` : '');
          }),
        ),
      );
    body.replaceChildren(...parts);
    if (parts.length === 0) show('Nothing due today and no open to-dos.');
  } catch (err) {
    dash.log('Habitica call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Habitica user ID and API token in settings.');
    show(`Could not reach Habitica (${String(err.code ?? 'error')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
