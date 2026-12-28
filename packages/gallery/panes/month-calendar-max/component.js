// A year at a glance: twelve months, today marked, days you click marked in dash.storage, and
// named holidays you add (once or every year) highlighted and listed. No network.
const months = document.getElementById('months');
const list = document.getElementById('hols');
const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const field = (name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
const message = document.getElementById('msg');
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const savedMarks = await dash.storage.get('marks').catch(() => undefined);
let marks = new Set(Array.isArray(savedMarks) ? savedMarks.filter((k) => DATE.test(k)) : []);
const savedHols = await dash.storage.get('holidays').catch(() => undefined);
/** @type {{ id: string, date: string, name: string, yearly: boolean }[]} */
let holidays = Array.isArray(savedHols)
  ? savedHols.filter((h) => h && DATE.test(h.date) && typeof h.name === 'string')
  : [];
let year = new Date().getFullYear();
let weekStart = 1;
let timer;
let saveTimer;

// Holidays that fall on a day of `y`: yearly ones by month and day, others by full date.
function holidaysIn(y) {
  const map = new Map();
  for (const h of holidays) {
    const k = h.yearly ? `${y}${h.date.slice(4)}` : h.date;
    if (!k.startsWith(String(y))) continue;
    map.set(k, [...(map.get(k) ?? []), h]);
  }
  return map;
}

// Saved a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    Promise.all([
      dash.storage.set('marks', [...marks].sort().slice(-1000)),
      dash.storage.set('holidays', holidays),
    ]).catch((err) => {
      message.textContent = 'Not saved, storage is busy. Try again in a minute.';
      dash.log('not saved:', err.code ?? err);
    });
  }, 1000);
}

function month(m, hols, today) {
  const box = document.createElement('section');
  box.className = 'month';
  const h = document.createElement('h3');
  const first = new Date(year, m, 1);
  h.textContent = first.toLocaleDateString('en-GB', { month: 'long' });
  box.setAttribute('aria-label', `${h.textContent} ${year}`);
  const grid = document.createElement('div');
  grid.className = 'days';
  for (let i = 0; i < 7; i += 1) {
    const s = document.createElement('span');
    s.className = 'dow';
    s.textContent = new Date(2024, 0, 1 + ((i + weekStart + 6) % 7)).toLocaleDateString('en-GB', {
      weekday: 'narrow',
    });
    grid.append(s);
  }
  const lead = (first.getDay() - weekStart + 7) % 7;
  for (let i = 0; i < lead; i += 1) grid.append(document.createElement('span'));
  const days = new Date(year, m + 1, 0).getDate();
  for (let d = 1; d <= days; d += 1) {
    const date = new Date(year, m, d);
    const k = key(date);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(d);
    b.dataset.k = k;
    const hol = hols.get(k);
    const cls = [];
    if (date.getDay() === 0 || date.getDay() === 6) cls.push('weekend');
    if (hol) cls.push('hol');
    if (marks.has(k)) cls.push('marked');
    if (k === today) cls.push('today');
    b.className = cls.join(' ');
    const words = [
      date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
    ];
    if (hol) words.push(hol.map((x) => x.name).join(', '));
    if (marks.has(k)) words.push('marked');
    b.setAttribute('aria-label', words.join(', '));
    b.setAttribute('aria-pressed', String(marks.has(k)));
    b.title = words.join(' · ');
    if (k === today) b.setAttribute('aria-current', 'date');
    b.addEventListener('click', () => {
      if (marks.has(k)) marks.delete(k);
      else marks.add(k);
      save();
      render(k);
    });
    grid.append(b);
  }
  box.append(h, grid);
  return box;
}

function render(focusKey) {
  clearTimeout(timer);
  const now = new Date();
  const today = key(now);
  const hols = holidaysIn(year);
  document.getElementById('year').textContent = String(year);
  document.getElementById('today').hidden = year === now.getFullYear();
  months.replaceChildren(...Array.from({ length: 12 }, (_, m) => month(m, hols, today)));
  if (focusKey)
    /** @type {HTMLElement | null} */ (months.querySelector(`[data-k="${focusKey}"]`))?.focus();

  const marked = [...marks].filter((k) => k.startsWith(String(year))).length;
  document.getElementById('count').textContent =
    `${marked} marked ${marked === 1 ? 'day' : 'days'} · ${hols.size} ${hols.size === 1 ? 'holiday' : 'holidays'} in ${year}`;
  const rows = [...hols.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  document.getElementById('nohols').hidden = rows.length > 0;
  list.replaceChildren(
    ...rows.flatMap(([k, hs]) =>
      hs.map((h) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="d"></span><span class="n"></span><button type="button" class="x">×</button>';
        const [d, n, x] = li.children;
        const [yy, mm, dd] = k.split('-').map(Number);
        d.textContent = new Date(yy, mm - 1, dd).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
        });
        n.textContent = h.yearly ? `${h.name} (yearly)` : h.name;
        x.setAttribute('aria-label', `Remove ${h.name}`);
        x.addEventListener('click', () => {
          holidays = holidays.filter((o) => o.id !== h.id);
          save();
          render();
        });
        return li;
      }),
    ),
  );
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  timer = setTimeout(render, Math.min(tomorrow.getTime() - now.getTime() + 1000, 3600000));
}

document.getElementById('prev').addEventListener('click', () => {
  year -= 1;
  render();
});
document.getElementById('next').addEventListener('click', () => {
  year += 1;
  render();
});
document.getElementById('today').addEventListener('click', () => {
  year = new Date().getFullYear();
  render();
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const date = field('date').value;
  const name = field('name').value.trim();
  if (!DATE.test(date) || name === '') {
    message.textContent = 'Give the holiday a date and a name.';
    return;
  }
  if (holidays.length >= 100) {
    message.textContent = 'Up to 100 holidays.';
    return;
  }
  message.textContent = '';
  holidays.push({
    id: `${Date.now()}-${Math.random()}`,
    date,
    name,
    yearly: field('yearly').checked,
  });
  year = Number(date.slice(0, 4));
  form.reset();
  save();
  render();
});

function settings(props) {
  weekStart = props.weekStart === 'Sunday' ? 0 : 1;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
