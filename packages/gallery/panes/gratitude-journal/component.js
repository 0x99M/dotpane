// Three lines a day of gratitude, kept in dash.storage as one value per month
// ("m:YYYY-MM" -> { "DD": [three lines] }). Shows yesterday's lines and this month's count.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KEEP_MONTHS = 12;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const pad = (n) => String(n).padStart(2, '0');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const monthKey = (d) => `m:${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const fmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

function clean(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [day, lines] of Object.entries(value))
    if (/^\d{2}$/u.test(day) && Array.isArray(lines))
      out[day] = [0, 1, 2].map((i) => (typeof lines[i] === 'string' ? lines[i].slice(0, 100) : ''));
  return out;
}

const months = new Map();
async function load(key) {
  if (months.has(key)) return months.get(key);
  let value = {};
  try {
    value = clean(await dash.storage.get(key));
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
  }
  months.set(key, value);
  return value;
}

// Drop months older than a year so storage stays small.
try {
  const oldest = monthKey(new Date(today().getFullYear(), today().getMonth() - KEEP_MONTHS + 1, 1));
  for (const key of await dash.storage.keys())
    if (/^m:\d{4}-\d{2}$/u.test(key) && key < oldest) await dash.storage.remove(key);
} catch (err) {
  dash.log('could not tidy old months:', err.code ?? err);
}

let day = today();
const timers = {};
function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    dash.storage
      .set(key, months.get(key) ?? {})
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const linesOf = (month, d) => month[pad(d.getDate())] ?? ['', '', ''];
const written = (lines) => lines.some((l) => l.trim() !== '');
function countText(month) {
  const n = Object.values(month).filter(written).length;
  return n > 0 ? `${n} day${n === 1 ? '' : 's'} written this month` : 'A fresh month';
}

async function render() {
  day = today();
  const month = await load(monthKey(day));
  const yesterday = addDays(day, -1);
  const before = await load(monthKey(yesterday));
  $('day').textContent = fmt.format(day);
  const lines = linesOf(month, day);
  for (let i = 0; i < 3; i += 1) {
    const input = $(`l${i}`);
    if (document.activeElement !== input) input.value = lines[i];
    input.parentElement.className = lines[i].trim() !== '' ? 'filled' : '';
  }
  const past = linesOf(before, yesterday).filter((l) => l.trim() !== '');
  $('past').hidden = past.length === 0;
  $('yesterday').replaceChildren(
    ...past.map((l) => {
      const li = document.createElement('li');
      li.textContent = l;
      li.dataset.dashPrivate = '';
      return li;
    }),
  );
  $('count').textContent = countText(month);
}

for (let i = 0; i < 3; i += 1) {
  const input = $(`l${i}`);
  input.addEventListener('input', () => {
    const key = monthKey(day);
    const month = months.get(key) ?? {};
    const lines = [...linesOf(month, day)];
    lines[i] = String(input.value).slice(0, 100);
    const k = pad(day.getDate());
    const next = Object.fromEntries(Object.entries(month).filter(([d]) => d !== k));
    if (written(lines)) next[k] = lines;
    months.set(key, next);
    input.parentElement.className = lines[i].trim() !== '' ? 'filled' : '';
    $('count').textContent = countText(next);
    save(key);
  });
}

function atMidnight() {
  setTimeout(
    () => {
      for (let i = 0; i < 3; i += 1) $(`l${i}`).blur();
      render().catch((err) => dash.log('render failed:', err));
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}
await render();
atMidnight();
