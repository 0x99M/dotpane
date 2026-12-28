// Year, quarter, month and week progress bars, a dot for every day of the year, and your own
// goals with target dates kept in dash.storage. No network; a local timer keeps it current.
const DAY = 86400000;
const SVG = 'http://www.w3.org/2000/svg';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const barsEl = document.getElementById('bars');
const dots = document.getElementById('dots');
const list = document.getElementById('goals');
const none = document.getElementById('nogoals');
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('gname'));
const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('gdate'));
const message = document.getElementById('msg');

let weekStart = 1; // 1 = Monday, 0 = Sunday
const saved = await dash.storage.get('goals').catch(() => undefined);
/** @type {{ id: string, name: string, date: string, created: number }[]} */
let goals = Array.isArray(saved)
  ? saved.filter((g) => g && typeof g.name === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(g.date))
  : [];
let shownDay = '';
let timer;

const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDay = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const daysBetween = (a, b) => Math.round((midnight(b).getTime() - midnight(a).getTime()) / DAY);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
}

function periods(now) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const q = Math.floor(m / 3);
  const today = midnight(now);
  const back = (today.getDay() - weekStart + 7) % 7;
  const weekFrom = new Date(y, m, today.getDate() - back);
  return [
    { name: String(y), from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1) },
    {
      name: `Q${q + 1}`,
      from: new Date(y, q * 3, 1),
      to: new Date(y, q * 3 + 3, 1),
    },
    {
      name: now.toLocaleDateString('en-GB', { month: 'long' }),
      from: new Date(y, m, 1),
      to: new Date(y, m + 1, 1),
    },
    {
      name: `Week ${isoWeek(now)}`,
      from: weekFrom,
      to: new Date(y, m, today.getDate() - back + 7),
    },
  ];
}

function renderBars(now) {
  const cards = periods(now).map((p) => {
    const share = Math.min(
      Math.max((now.getTime() - p.from.getTime()) / (p.to.getTime() - p.from.getTime()), 0),
      1,
    );
    const left = daysBetween(now, p.to) - 1;
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML =
      '<div class="top"><span></span><b></b></div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span></span></div><small></small>';
    const [top, bar, small] = card.children;
    top.children[0].textContent = p.name;
    top.children[1].textContent = `${(share * 100).toFixed(1)}%`;
    bar.setAttribute('aria-label', `${p.name} passed`);
    bar.setAttribute('aria-valuenow', (share * 100).toFixed(1));
    /** @type {HTMLElement} */ (bar.firstElementChild).style.width = `${share * 100}%`;
    small.textContent = left <= 0 ? 'Last day' : `${plural(left, 'day')} left`;
    return card;
  });
  barsEl.replaceChildren(...cards);
}

function renderDots(now) {
  const y = now.getFullYear();
  const jan1 = new Date(y, 0, 1);
  const total = daysBetween(jan1, new Date(y + 1, 0, 1));
  const lead = (jan1.getDay() - weekStart + 7) % 7;
  const cols = Math.ceil((lead + total) / 7);
  const goalDays = new Set(goals.map((g) => g.date));
  const todayIndex = daysBetween(jan1, now);
  dots.setAttribute('viewBox', `0 0 ${cols * 11 + 2} ${7 * 11 + 14}`);
  dots.setAttribute(
    'aria-label',
    `A dot for each day of ${y}: ${todayIndex} passed, ${total - todayIndex - 1} to come`,
  );
  const parts = [];
  for (let i = 0; i < total; i += 1) {
    const day = new Date(y, 0, 1 + i);
    const cell = lead + i;
    const c = document.createElementNS(SVG, 'circle');
    c.setAttribute('cx', String(Math.floor(cell / 7) * 11 + 6));
    c.setAttribute('cy', String((cell % 7) * 11 + 18));
    c.setAttribute('r', '4');
    let cls = i < todayIndex ? 'past' : i === todayIndex ? 'today' : 'future';
    if (goalDays.has(dayKey(day))) cls += ' goal';
    c.setAttribute('class', cls);
    const title = document.createElementNS(SVG, 'title');
    title.textContent = day.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    c.append(title);
    parts.push(c);
    if (day.getDate() === 1) {
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', String(Math.floor(cell / 7) * 11 + 2));
      t.setAttribute('y', '8');
      t.textContent = MONTHS[day.getMonth()];
      parts.push(t);
    }
  }
  dots.replaceChildren(...parts);
}

function renderGoals(now) {
  none.hidden = goals.length > 0;
  const sorted = [...goals].sort((a, b) => a.date.localeCompare(b.date));
  list.replaceChildren(
    ...sorted.map((g) => {
      const target = parseDay(g.date);
      const left = daysBetween(now, target);
      const span = Math.max(daysBetween(new Date(g.created), target), 1);
      const share = Math.min(Math.max(1 - left / span, 0), 1);
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="gname" data-dash-private></span><span class="gleft"></span><div class="bar"><span></span></div><button type="button" class="remove">×</button>';
      const [name, leftEl, bar, remove] = li.children;
      name.textContent = g.name;
      /** @type {HTMLElement} */ (name).title =
        `Target ${target.toLocaleDateString('en-GB', { dateStyle: 'medium' })}`;
      leftEl.textContent =
        left > 0
          ? `${plural(left, 'day')} left`
          : left === 0
            ? 'Due today'
            : `${plural(-left, 'day')} past`;
      if (left < 0) li.classList.add('late');
      /** @type {HTMLElement} */ (bar.firstElementChild).style.width = `${share * 100}%`;
      remove.setAttribute('aria-label', `Remove goal ${g.name}`);
      remove.addEventListener('click', () => {
        goals = goals.filter((x) => x.id !== g.id);
        save();
        render(true);
      });
      return li;
    }),
  );
}

function save() {
  dash.storage.set('goals', goals).catch((err) => {
    message.textContent = 'Not saved, try again in a minute.';
    dash.log('goals not saved:', err.code ?? err);
  });
}

function render(full) {
  clearTimeout(timer);
  const now = new Date();
  const key = dayKey(now);
  const year = now.getFullYear();
  document.getElementById('year').textContent = `${year} at a glance`;
  const left = daysBetween(now, new Date(year + 1, 0, 1)) - 1;
  document.getElementById('left').textContent = `${plural(left, 'day')} left this year`;
  renderBars(now);
  if (full || key !== shownDay) {
    shownDay = key;
    renderDots(now);
    renderGoals(now);
  }
  timer = setTimeout(() => render(false), 10000);
}

document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  const date = dateInput.value;
  message.textContent = '';
  if (name === '' || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    message.textContent = 'Give the goal a name and a target date.';
    return;
  }
  if (goals.length >= 30) {
    message.textContent = 'Up to 30 goals.';
    return;
  }
  goals.push({
    id: `${Date.now()}-${Math.random()}`,
    name,
    date,
    created: Date.now(),
  });
  nameInput.value = '';
  dateInput.value = '';
  save();
  render(true);
});

function settings(props) {
  weekStart = props.weekStart === 'Sunday' ? 0 : 1;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render(true);
});
render(true);
