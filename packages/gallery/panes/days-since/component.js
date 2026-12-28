// A "days since" counter for one event from the props, with the same span in weeks and in
// months. It needs no network; it checks every minute whether a new day has started.
const DAY = 86400000;
const big = document.getElementById('big');
const unit = document.getElementById('unit');
const since = document.getElementById('since');
const split = document.getElementById('split');
const note = document.getElementById('note');
let start = new Date();
let timer;

function parse(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const date = new Date(y, mo - 1, d);
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Whole months and the days after them, counted on the calendar.
function monthsAndDays(from, to) {
  let months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
  if (to.getDate() < from.getDate()) months -= 1;
  const anchor = new Date(from.getFullYear(), from.getMonth() + months, from.getDate());
  return [months, Math.round((to.getTime() - anchor.getTime()) / DAY)];
}

function settings(props) {
  const text = String(props.date ?? '').trim();
  const date = text === '' ? null : parse(text);
  note.textContent = text !== '' && date === null ? `"${text}" is not a date like 2026-03-14` : '';
  start = date ?? new Date(new Date().getFullYear(), 0, 1);
  const label = String(props.label ?? '').trim();
  document.getElementById('label').textContent = label || 'Days since';
}

function render() {
  clearTimeout(timer);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today.getTime() - start.getTime()) / DAY);
  const future = days < 0;
  const n = Math.abs(days);
  big.textContent = n.toLocaleString('en-GB');
  unit.textContent = `${n === 1 ? 'day' : 'days'} ${future ? 'to go' : 'since'}`;
  since.textContent = start.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const [a, b] = future ? [today, start] : [start, today];
  const [months, rest] = monthsAndDays(a, b);
  const parts = [`${plural(Math.floor(n / 7), 'week')} ${plural(n % 7, 'day')}`];
  if (months > 0) parts.push(`${plural(months, 'month')} ${plural(rest, 'day')}`);
  split.textContent = parts.join(' · ');
  timer = setTimeout(render, 60000);
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
