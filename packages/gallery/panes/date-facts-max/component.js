// Today's date facts plus a date calculator: the difference between two dates (in days,
// weeks, months and working days) and a date plus or minus days, working days, weeks or
// months. No network; a local timer moves the facts on at midnight.
const DAY = 86400000;
const WEEKENDS = { 'Saturday and Sunday': [6, 0], 'Friday and Saturday': [5, 6], Sunday: [0] };
const tiles = document.getElementById('tiles');
const $ = (id) => document.getElementById(id);
const input = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
let weekend = WEEKENDS['Saturday and Sunday'];
let timer;

const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const between = (a, b) => Math.round((midnight(b).getTime() - midnight(a).getTime()) / DAY);
const plural = (n, word) => `${n.toLocaleString('en-GB')} ${word}${Math.abs(n) === 1 ? '' : 's'}`;
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const long = (d) =>
  d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
const isWorkday = (d) => !weekend.includes(d.getDay());

function parse(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const year = t.getUTCFullYear();
  return [Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7), year];
}
const isoWeeksIn = (y) => isoWeek(new Date(y, 11, 28))[0];
const dayOfYear = (d) => between(new Date(d.getFullYear(), 0, 1), d) + 1;

// Whole months from a to b (a <= b), and the days after them.
function monthsAndDays(a, b) {
  let months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (b.getDate() < a.getDate()) months -= 1;
  const anchor = new Date(a.getFullYear(), a.getMonth() + months, a.getDate());
  return [months, between(anchor, b)];
}

function tile(label, value, note) {
  const div = document.createElement('div');
  div.className = 'tile';
  div.innerHTML = '<span class="label"></span><b></b><span class="note"></span>';
  div.children[0].textContent = label;
  div.children[1].textContent = value;
  div.children[2].textContent = note;
  return div;
}

function renderFacts() {
  clearTimeout(timer);
  const now = new Date();
  const y = now.getFullYear();
  const total = between(new Date(y, 0, 1), new Date(y + 1, 0, 1));
  const doy = dayOfYear(now);
  const [week, weekYear] = isoWeek(now);
  const q = Math.floor(now.getMonth() / 3);
  const qStart = new Date(y, q * 3, 1);
  let toWeekend = 0;
  while (!weekend.includes((now.getDay() + toWeekend) % 7)) toWeekend += 1;
  $('date').textContent = long(now);
  tiles.replaceChildren(
    tile('Day of the year', String(doy), `of ${total}${total === 366 ? ', a leap year' : ''}`),
    tile(
      'ISO week',
      String(week),
      `of ${isoWeeksIn(weekYear)}${weekYear !== y ? ` in ${weekYear}` : ''}`,
    ),
    tile(
      'Quarter',
      `Q${q + 1}`,
      `day ${between(qStart, now) + 1} of ${between(qStart, new Date(y, q * 3 + 3, 1))}`,
    ),
    tile(
      'Weekend',
      toWeekend === 0 ? 'Now' : plural(toWeekend, 'day'),
      toWeekend === 0 ? 'enjoy it' : 'to go',
    ),
    tile(
      'Year left',
      plural(total - doy, 'day'),
      `${Math.round(((total - doy) / total) * 100)}% of ${y}`,
    ),
    tile(
      'Month',
      `${now.getDate()} / ${new Date(y, now.getMonth() + 1, 0).getDate()}`,
      now.toLocaleDateString('en-GB', { month: 'long' }),
    ),
  );
  // This week, Monday first, with today and the weekend marked.
  const monday = new Date(y, now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  $('week').replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const li = document.createElement('li');
      li.className = `${isWorkday(d) ? '' : 'off'}${between(d, now) === 0 ? ' today' : ''}`;
      li.innerHTML = '<span></span><b></b>';
      li.children[0].textContent = d.toLocaleDateString('en-GB', { weekday: 'short' });
      li.children[1].textContent = String(d.getDate());
      return li;
    }),
  );
  $('week').setAttribute('aria-label', `Week ${week}`);
  const tomorrow = new Date(y, now.getMonth(), now.getDate() + 1);
  timer = setTimeout(renderFacts, Math.min(tomorrow.getTime() - now.getTime() + 1000, 3600000));
}

function line(text, strong) {
  const p = document.createElement(strong ? 'strong' : 'span');
  p.textContent = text;
  return p;
}

function diff() {
  const a = parse(input('from').value);
  const b = parse(input('to').value);
  const out = $('diffout');
  if (!a || !b) {
    out.replaceChildren(line('Pick two dates.'));
    return;
  }
  const back = b < a;
  const [x, y] = back ? [b, a] : [a, b];
  const end = input('inclusive').checked ? 1 : 0;
  const days = between(x, y) + end;
  let work = 0;
  const d = new Date(x);
  for (let i = 0; i < days && i < 40000; i += 1) {
    if (isWorkday(d)) work += 1;
    d.setDate(d.getDate() + 1);
  }
  const [months, rest] = monthsAndDays(
    x,
    new Date(y.getFullYear(), y.getMonth(), y.getDate() + end),
  );
  const parts = [line(plural(days, 'day') + (back ? ' back' : ''), true)];
  parts.push(line(`${plural(Math.floor(days / 7), 'week')} ${plural(days % 7, 'day')}`));
  if (months > 0) {
    const yrs = Math.floor(months / 12);
    parts.push(
      line(
        `${yrs > 0 ? `${plural(yrs, 'year')} ` : ''}${plural(months % 12, 'month')} ${plural(rest, 'day')}`,
      ),
    );
  }
  parts.push(line(`${plural(work, 'working day')}${end ? ', both ends counted' : ''}`));
  out.replaceChildren(...parts);
}

function add() {
  const start = parse(input('start').value);
  const n = Math.trunc(Number(input('n').value));
  const unit = input('unit').value;
  const out = $('addout');
  if (!start || !Number.isFinite(n) || Math.abs(n) > 36500) {
    out.replaceChildren(line('Pick a date and a number up to 36,500.'));
    return;
  }
  let d = new Date(start);
  if (unit === 'days') d.setDate(d.getDate() + n);
  else if (unit === 'weeks') d.setDate(d.getDate() + n * 7);
  else if (unit === 'months') {
    // The same day of the month, or the month's last day when it is shorter.
    const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    d = new Date(target.getFullYear(), target.getMonth(), Math.min(start.getDate(), last));
  } else {
    const step = n < 0 ? -1 : 1;
    for (let left = Math.abs(n); left > 0;) {
      d.setDate(d.getDate() + step);
      if (isWorkday(d)) left -= 1;
    }
  }
  const [week] = isoWeek(d);
  out.replaceChildren(
    line(long(d), true),
    line(
      `Day ${dayOfYear(d)} · ISO week ${week} · ${plural(between(new Date(), d), 'day')} from today`,
    ),
  );
}

for (const id of ['from', 'to', 'inclusive']) $(id).addEventListener('input', diff);
for (const id of ['start', 'n', 'unit']) $(id).addEventListener('input', add);
for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]')) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
  });

function settings(props) {
  weekend = WEEKENDS[String(props.weekend)] ?? WEEKENDS['Saturday and Sunday'];
}

const today = new Date();
input('from').value = iso(today);
input('to').value = iso(new Date(today.getFullYear(), 11, 31));
input('start').value = iso(today);
settings(dash.props);
dash.onProps((props) => {
  settings(props);
  renderFacts();
  diff();
  add();
});
renderFacts();
diff();
add();
