// Converts a Unix timestamp (seconds or milliseconds) into a date and a date into a timestamp,
// shown in UTC, local time and the zones from the props. Runs in the browser only; the last
// input is kept in dash.storage.
const input = /** @type {HTMLInputElement} */ (document.getElementById('input'));
const note = document.getElementById('note');
const rows = document.getElementById('rows');
const zonesList = document.getElementById('zones');

const UNITS = /** @type {const} */ ([
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
]);
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
/** @type {Map<string, Intl.DateTimeFormat | null>} */
const formats = new Map();
let zones = zonesFrom(dash.props);
let timer;
/** @type {HTMLElement | null} */
let relCell = null;
let shown = 0;

function zonesFrom(props) {
  const raw = Array.isArray(props.zones) ? props.zones : [];
  const names = raw.map((z) => String(z).trim().slice(0, 60)).filter((z) => z !== '');
  return [...new Set(names)].slice(0, 6);
}

// One formatter per zone; null when the browser does not know the zone.
function formatIn(zone, offset = true) {
  const key = `${zone ?? ''}|${String(offset)}`;
  if (!formats.has(key)) {
    try {
      formats.set(
        key,
        new Intl.DateTimeFormat('en-GB', {
          timeZone: zone,
          weekday: 'short',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
          ...(offset ? { timeZoneName: 'shortOffset' } : {}),
        }),
      );
    } catch {
      formats.set(key, null);
    }
  }
  return formats.get(key);
}

// A number is a Unix time: 12+ digits are milliseconds, 15+ microseconds, 18+ nanoseconds.
function parse(text) {
  const t = text.trim();
  if (t === '') return { ms: Date.now(), how: 'Showing the current time.' };
  if (/^[-+]?\d+(\.\d+)?$/u.test(t)) {
    const n = Number(t);
    const digits = t.replace(/^[-+]/u, '').split('.')[0].length;
    if (digits >= 18) return { ms: n / 1e6, how: 'Read as nanoseconds.' };
    if (digits >= 15) return { ms: n / 1e3, how: 'Read as microseconds.' };
    if (digits >= 12) return { ms: n, how: 'Read as milliseconds.' };
    return { ms: n * 1000, how: 'Read as seconds.' };
  }
  // "2026-11-16 09:30" is not ISO; the T makes it one, read in your time zone.
  const iso = t.replace(/^(\d{4}-\d{2}-\d{2})[ ](\d)/u, '$1T$2');
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const how = /^\d{4}-\d{2}-\d{2}$/u.test(iso)
    ? 'Read as a date at midnight UTC.'
    : /(Z|[+-]\d{2}:?\d{2}|UTC|GMT)$/iu.test(iso)
      ? 'Read as a date with its own offset.'
      : 'Read as a date in your time zone.';
  return { ms, how };
}

function relative(ms) {
  const diff = (ms - Date.now()) / 1000;
  if (Math.abs(diff) < 1) return 'now';
  for (const [unit, size] of UNITS)
    if (Math.abs(diff) >= size || unit === 'second')
      return rtf.format(Math.round(diff / size), unit);
  return 'now';
}

function row(label, value, cls = '') {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  dd.title = value;
  if (cls) dd.className = cls;
  return [dt, dd];
}

function render() {
  const got = parse(input.value);
  const date = got ? new Date(got.ms) : null;
  if (!got || !date || !Number.isFinite(date.getTime())) {
    note.textContent = got ? 'That date is out of range.' : 'Not a timestamp or a date I can read.';
    note.className = 'note bad';
    rows.replaceChildren();
    relCell = null;
    zonesList.replaceChildren();
    return;
  }
  note.textContent = got.how;
  note.className = 'note';
  const ms = date.getTime();
  const rel = row('Relative', relative(ms), 'rel');
  relCell = rel[1];
  shown = ms;
  rows.replaceChildren(
    ...row('Seconds', String(Math.floor(ms / 1000))),
    ...row('Milliseconds', String(Math.round(ms))),
    ...row('ISO 8601', date.toISOString()),
    ...row('UTC', `${formatIn('UTC', false)?.format(date) ?? ''} UTC`),
    ...row('Your time', formatIn(undefined)?.format(date) ?? ''),
    ...rel,
  );
  zonesList.replaceChildren(
    ...zones.map((zone) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = zone;
      name.title = zone;
      const value = document.createElement('b');
      const f = formatIn(zone);
      value.textContent = f ? f.format(date) : 'Unknown time zone';
      if (!f) value.className = 'bad';
      li.append(name, value);
      return li;
    }),
  );
  if (zones.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Add time zones in the pane settings.';
    zonesList.append(li);
  }
}

// Every second: an empty input shows the clock, otherwise only the relative time moves
// (redrawing everything would drop a text selection).
function tick() {
  if (input.value.trim() === '') render();
  else if (relCell) relCell.textContent = relative(shown);
  setTimeout(tick, 1000 - (Date.now() % 1000));
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('input', input.value.slice(0, 200))
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

input.addEventListener('input', () => {
  render();
  save();
});
document.getElementById('form').addEventListener('submit', (e) => e.preventDefault());
document.getElementById('now').addEventListener('click', () => {
  input.value = String(Math.floor(Date.now() / 1000));
  render();
  save();
  input.focus();
});
dash.onProps((props) => {
  zones = zonesFrom(props);
  render();
});

try {
  const saved = await dash.storage.get('input');
  if (typeof saved === 'string') input.value = saved.slice(0, 200);
} catch (err) {
  dash.log('could not read input:', err.code ?? err);
}
tick();
