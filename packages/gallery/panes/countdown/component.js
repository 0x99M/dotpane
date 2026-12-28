// Counts the days, hours, minutes and seconds to one date from the props, and once it has
// passed, counts up from it. It needs no network; a local timer ticks every second.
const title = document.getElementById('label');
const when = document.getElementById('when');
const note = document.getElementById('note');
const cells = ['d', 'h', 'm', 's'].map((id) => document.getElementById(id));
const units = document.getElementById('units');
let target = 0;
let showSeconds = true;
let timer;

// "2027-03-14", "2027-03-14T09:30" or "2027-03-14 09:30", in your own time zone.
function parse(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/u.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map((v) => Number(v ?? 0));
  const date = new Date(y, mo - 1, d, h, mi);
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

function settings(props) {
  const text = String(props.date ?? '').trim();
  const label = String(props.label ?? '').trim();
  let date = text === '' ? null : parse(text);
  note.textContent = text !== '' && date === null ? `"${text}" is not a date like 2027-03-14` : '';
  if (date === null) date = new Date(new Date().getFullYear() + 1, 0, 1);
  target = date.getTime();
  title.textContent = label || (text === '' || note.textContent ? 'New Year' : 'Countdown');
  when.textContent = date.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  showSeconds = props.showSeconds !== false;
  cells[3].parentElement.hidden = !showSeconds;
}

function tick() {
  clearTimeout(timer);
  const diff = target - Date.now();
  const past = diff < 0;
  let rest = Math.floor(Math.abs(diff) / 1000);
  const parts = [Math.floor(rest / 86400), 0, 0, 0];
  rest %= 86400;
  parts[1] = Math.floor(rest / 3600);
  parts[2] = Math.floor((rest % 3600) / 60);
  parts[3] = rest % 60;
  cells.forEach((cell, i) => {
    cell.textContent = i === 0 ? String(parts[0]) : String(parts[i]).padStart(2, '0');
  });
  units.dataset.past = String(past);
  document.getElementById('dir').textContent = past ? 'since' : 'to go until';
  timer = setTimeout(tick, 1000 - (Date.now() % 1000));
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  tick();
});
tick();
