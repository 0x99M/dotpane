// A month calendar with today marked and ISO week numbers, and buttons for the months before
// and after. It needs no network; a local timer moves "today" on at midnight.
const DAY = 86400000;
const table = document.getElementById('cal');
const title = document.getElementById('title');
const todayBtn = document.getElementById('today');
let weekStart = 1; // 1 = Monday, 0 = Sunday
let weekNumbers = true;
let shown = new Date(); // any day in the month on screen
let timer;

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
}

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

function render() {
  clearTimeout(timer);
  const now = new Date();
  const y = shown.getFullYear();
  const m = shown.getMonth();
  const first = new Date(y, m, 1);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const weeks = Math.ceil((lead + days) / 7);
  title.textContent = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  todayBtn.hidden = y === now.getFullYear() && m === now.getMonth();

  const head = document.createElement('tr');
  if (weekNumbers) {
    const th = document.createElement('th');
    th.className = 'wk';
    th.textContent = 'Wk';
    th.title = 'ISO week';
    head.append(th);
  }
  for (let i = 0; i < 7; i += 1) {
    const th = document.createElement('th');
    const d = new Date(2024, 0, 1 + ((i + weekStart + 6) % 7)); // 1 Jan 2024 was a Monday
    th.textContent = d.toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2);
    th.setAttribute('abbr', d.toLocaleDateString('en-GB', { weekday: 'long' }));
    head.append(th);
  }
  const rows = [head];
  for (let w = 0; w < weeks; w += 1) {
    const tr = document.createElement('tr');
    const rowStart = new Date(y, m, 1 - lead + w * 7);
    if (weekNumbers) {
      const td = document.createElement('td');
      td.className = 'wk';
      // The ISO week is the one its Thursday falls in; take the row's Monday.
      td.textContent = String(isoWeek(new Date(y, m, 1 - lead + w * 7 + ((8 - weekStart) % 7))));
      tr.append(td);
    }
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(rowStart.getFullYear(), rowStart.getMonth(), rowStart.getDate() + i);
      const td = document.createElement('td');
      const span = document.createElement('span');
      span.textContent = String(d.getDate());
      td.append(span);
      const cls = [];
      if (d.getMonth() !== m) cls.push('other');
      if (d.getDay() === 0 || d.getDay() === 6) cls.push('weekend');
      if (sameDay(d, now)) {
        cls.push('today');
        td.setAttribute('aria-current', 'date');
      }
      td.className = cls.join(' ');
      tr.append(td);
    }
    rows.push(tr);
  }
  table.replaceChildren(...rows);
  table.setAttribute('aria-label', title.textContent);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  timer = setTimeout(render, Math.min(tomorrow.getTime() - now.getTime() + 1000, 3600000));
}

function move(months) {
  shown = new Date(shown.getFullYear(), shown.getMonth() + months, 1);
  render();
}
document.getElementById('prev').addEventListener('click', () => move(-1));
document.getElementById('next').addEventListener('click', () => move(1));
todayBtn.addEventListener('click', () => {
  shown = new Date();
  render();
});

function settings(props) {
  weekStart = props.weekStart === 'Sunday' ? 0 : 1;
  weekNumbers = props.weekNumbers !== false;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
