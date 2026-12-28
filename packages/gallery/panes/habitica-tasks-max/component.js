// Habitica from a pane: your health, experience and mana bars, level and gold, and your dailies,
// to-dos and habits with buttons that score them (POST /tasks/{id}/score/up|down). Stats and
// tasks reload every 10 minutes; a score updates the bars from Habitica's answer at once.
const API = 'https://habitica.com/api/v3';
const HEADERS = {
  'x-api-user': '{{secrets.HABITICA_USER_ID}}',
  'x-api-key': '{{secrets.HABITICA_API_TOKEN}}',
  'x-client': '{{secrets.HABITICA_USER_ID}}-Dotpane',
};

const msg = document.getElementById('msg');
const who = document.getElementById('who');
const gold = document.getElementById('gold');
const bars = document.getElementById('bars');
const list = document.getElementById('list');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let stats = {};
let tasks = [];
let tab = 'daily';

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
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (res.status === 401 || res.status === 403)
    throw new Error('Habitica did not accept the user ID and API token. Check them in settings.');
  if (res.status === 429) throw new Error('Habitica is rate limiting. Try again in a minute.');
  const data = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok || data.success === false)
    throw new Error(`Habitica: ${String(data.message ?? `answered ${res.status}`)}`);
  return data.data;
}

function why(err) {
  dash.log('Habitica call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Habitica user ID and API token in settings.';
  return err.code ? `Could not reach Habitica (${String(err.code)}).` : String(err.message);
}

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function renderStats() {
  const s = stats;
  const items = [
    ['Health', 'hp', n(s.hp), n(s.maxHealth) || 50],
    ['Experience', 'xp', n(s.exp), n(s.toNextLevel) || 1],
    ['Mana', 'mp', n(s.mp), n(s.maxMP) || 1],
  ];
  bars.replaceChildren(
    ...items.flatMap(([label, cls, value, max]) => {
      const meter = el('span', `meter ${String(cls)}`);
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-label', String(label));
      meter.setAttribute('aria-valuenow', String(Math.round(Number(value))));
      meter.setAttribute('aria-valuemax', String(Math.round(Number(max))));
      const fill = el('span');
      fill.style.width = `${Math.min(Math.max(Number(value) / Number(max), 0), 1) * 100}%`;
      meter.append(fill);
      return [
        el('span', 'label', String(label)),
        meter,
        el('span', 'side', `${Math.floor(Number(value))} / ${Math.round(Number(max))}`),
      ];
    }),
  );
  const cls = s.class ? ` ${String(s.class).replace('wizard', 'mage')}` : '';
  who.textContent = `Level ${n(s.lvl)}${cls}`;
  gold.textContent = `${Math.floor(n(s.gp))} gold`;
}

async function score(task, direction, button) {
  button.disabled = true;
  try {
    const d = await call(
      `/tasks/${encodeURIComponent(String(task.id ?? task._id))}/score/${direction}`,
      {
        method: 'POST',
      },
    );
    const before = n(stats.exp);
    stats = { ...stats, hp: d?.hp, mp: d?.mp, exp: d?.exp, gp: d?.gp, lvl: d?.lvl ?? stats.lvl };
    if (task.type === 'daily' || task.type === 'todo') task.completed = direction === 'up';
    if (task.type === 'todo') task.justDone = true;
    if (task.type === 'daily')
      task.streak = Math.max(n(task.streak) + (direction === 'up' ? 1 : -1), 0);
    if (task.type === 'habit') {
      if (direction === 'up') task.counterUp = n(task.counterUp) + 1;
      else task.counterDown = n(task.counterDown) + 1;
    }
    const gained = n(d?.exp) - before;
    show(gained > 0 ? `+${Math.round(gained)} XP` : 'Scored.');
    render();
  } catch (err) {
    button.disabled = false;
    show(why(err));
  }
}

function scoreButton(task, direction, label, pressed) {
  const b = el('button', pressed ? 'tick done' : 'tick', label);
  b.type = 'button';
  b.setAttribute(
    'aria-label',
    `${direction === 'up' ? 'Score' : 'Undo'} ${String(task.text ?? 'task')}`,
  );
  b.addEventListener('click', () => void score(task, direction, b));
  return b;
}

function taskRow(task) {
  const li = el('li');
  const side = el('span', 'side');
  if (task.type === 'habit') {
    const buttons = el('span', 'pair');
    if (task.up !== false) buttons.append(scoreButton(task, 'up', '+', false));
    if (task.down !== false) buttons.append(scoreButton(task, 'down', '−', false));
    li.append(buttons);
    side.textContent = `+${n(task.counterUp)} / −${n(task.counterDown)}`;
  } else {
    li.append(
      scoreButton(task, task.completed ? 'down' : 'up', task.completed ? '✓' : '', task.completed),
    );
    const bits = [];
    if (task.type === 'daily' && n(task.streak) > 0) bits.push(`streak ${n(task.streak)}`);
    const list = Array.isArray(task.checklist) ? task.checklist : [];
    if (list.length > 0) bits.push(`${list.filter((c) => c?.completed).length}/${list.length}`);
    const due = task.date ? Date.parse(task.date) : Number.NaN;
    if (Number.isFinite(due)) bits.push(`due ${dayFormat.format(due)}`);
    side.textContent = bits.join(' · ');
  }
  if (task.completed) li.classList.add('done');
  const name = el('span', 'name', String(task.text ?? ''));
  name.dataset.dashPrivate = '';
  li.append(name, side);
  return li;
}

function render() {
  renderStats();
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  const shown = tasks.filter((t) => {
    if (t.type !== tab) return false;
    if (tab === 'daily') return t.isDue === true;
    if (tab === 'todo') return !t.completed || t.justDone;
    return true;
  });
  const dailies = tasks.filter((t) => t.type === 'daily' && t.isDue);
  for (const b of tabs) {
    const kind = b.dataset.tab;
    const count =
      kind === 'daily'
        ? `${dailies.filter((t) => t.completed).length}/${dailies.length}`
        : String(tasks.filter((t) => t.type === kind && !t.completed).length);
    b.textContent = `${String(b.dataset.label)} ${count}`;
  }
  list.replaceChildren(...shown.map(taskRow));
  if (shown.length === 0)
    list.append(el('li', 'msg', tab === 'daily' ? 'No dailies due today.' : 'Nothing here.'));
}

async function load() {
  msg.hidden = true;
  try {
    const [user, all] = await Promise.all([
      call('/user?userFields=stats,profile.name'),
      call('/tasks/user'),
    ]);
    stats = user?.stats ?? {};
    tasks = (Array.isArray(all) ? all : []).filter((t) => t && t.type !== 'reward');
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'daily';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
