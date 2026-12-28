// Today's date with a few facts about it: day of the year, ISO week, quarter, days to the
// weekend and to the end of the year. No network; a local timer moves it on at midnight.
const DAY = 86400000;
const WEEKENDS = { 'Saturday and Sunday': [6, 0], 'Friday and Saturday': [5, 6], Sunday: [0] };
const tiles = document.getElementById('tiles');
let weekend = WEEKENDS['Saturday and Sunday'];
let timer;

const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const between = (a, b) => Math.round((midnight(b).getTime() - midnight(a).getTime()) / DAY);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const year = t.getUTCFullYear();
  return [Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7), year];
}
// A year has 53 ISO weeks when 28 December is in week 53.
const isoWeeksIn = (y) => isoWeek(new Date(y, 11, 28))[0];

function tile(label, value, note) {
  const div = document.createElement('div');
  div.className = 'tile';
  div.innerHTML = '<span class="label"></span><b></b><span class="note"></span>';
  div.children[0].textContent = label;
  div.children[1].textContent = value;
  div.children[2].textContent = note;
  return div;
}

function render() {
  clearTimeout(timer);
  const now = new Date();
  const y = now.getFullYear();
  const total = between(new Date(y, 0, 1), new Date(y + 1, 0, 1));
  const doy = between(new Date(y, 0, 1), now) + 1;
  const [week, weekYear] = isoWeek(now);
  const q = Math.floor(now.getMonth() / 3);
  const qStart = new Date(y, q * 3, 1);
  const qDays = between(qStart, new Date(y, q * 3 + 3, 1));
  let toWeekend = 0;
  while (!weekend.includes((now.getDay() + toWeekend) % 7)) toWeekend += 1;

  document.getElementById('date').textContent = now.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  tiles.replaceChildren(
    tile('Day of the year', String(doy), `of ${total}${total === 366 ? ', a leap year' : ''}`),
    tile(
      'ISO week',
      String(week),
      `of ${isoWeeksIn(weekYear)}${weekYear !== y ? ` in ${weekYear}` : ''}`,
    ),
    tile('Quarter', `Q${q + 1}`, `day ${between(qStart, now) + 1} of ${qDays}`),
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
  const tomorrow = new Date(y, now.getMonth(), now.getDate() + 1);
  timer = setTimeout(render, Math.min(tomorrow.getTime() - now.getTime() + 1000, 3600000));
}

function settings(props) {
  weekend = WEEKENDS[String(props.weekend)] ?? WEEKENDS['Saturday and Sunday'];
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
