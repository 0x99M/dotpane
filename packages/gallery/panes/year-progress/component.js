// Shows how much of this year (and of today) has passed, as a percentage and a bar, with the
// days left. It needs no network; a local timer updates it every second.
const pct = document.getElementById('pct');
const yearFill = document.getElementById('yearfill');
const yearBar = document.getElementById('yearbar');
const days = document.getElementById('days');
const todayRow = document.getElementById('todayrow');
const todayPct = document.getElementById('todaypct');
const todayFill = document.getElementById('todayfill');
const todayBar = document.getElementById('todaybar');
let decimals = 1;
let showToday = true;
let timer;

function settings(props) {
  const d = Number(props.decimals);
  decimals = Number.isFinite(d) ? Math.min(Math.max(Math.round(d), 0), 4) : 1;
  showToday = props.showToday !== false;
  todayRow.hidden = !showToday;
  todayBar.hidden = !showToday;
}

function setBar(bar, fill, share) {
  const value = Math.min(Math.max(share * 100, 0), 100);
  fill.style.width = `${value}%`;
  bar.setAttribute('aria-valuenow', value.toFixed(1));
}

function tick() {
  clearTimeout(timer);
  const now = new Date();
  const year = now.getFullYear();
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const share = (now.getTime() - start) / (end - start);
  const dayStart = new Date(year, now.getMonth(), now.getDate()).getTime();
  const dayEnd = new Date(year, now.getMonth(), now.getDate() + 1).getTime();
  const total = Math.round((end - start) / 86400000);
  const dayOfYear = Math.round((dayStart - start) / 86400000) + 1;
  const left = total - dayOfYear;

  document.getElementById('year').textContent = String(year);
  pct.textContent = (share * 100).toFixed(decimals);
  setBar(yearBar, yearFill, share);
  days.textContent = `Day ${dayOfYear} of ${total}`;
  document.getElementById('left').textContent =
    left === 0 ? 'Last day of the year' : `${left} ${left === 1 ? 'day' : 'days'} left`;
  if (showToday) {
    const dayShare = (now.getTime() - dayStart) / (dayEnd - dayStart);
    todayPct.textContent = `${(dayShare * 100).toFixed(Math.min(decimals, 1))}%`;
    setBar(todayBar, todayFill, dayShare);
  }
  timer = setTimeout(tick, 1000 - (Date.now() % 1000));
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  tick();
});
tick();
