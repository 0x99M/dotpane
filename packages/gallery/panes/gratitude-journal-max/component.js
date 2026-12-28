// A gratitude journal kept in dash.storage, one value per month ("m:YYYY-MM" -> { "DD":
// [three lines] }): a prompt a day, a calendar of entries, streaks, and search over 18 months.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KEEP_MONTHS = 18;
const MONTH = /^m:\d{4}-\d{2}$/u;
const PROMPTS = [
  'Someone who made today easier',
  'A small thing that went right',
  'Something you are looking forward to',
  'A place you love to be',
  'Something you learned recently',
  'A meal you enjoyed',
  'A friend you are glad to have',
  'Something in nature you noticed',
  'A skill you are thankful for',
  'A moment that made you laugh',
  'Something your body let you do today',
  'A comfort at home',
  'A book, song or film you are glad exists',
  'Someone who taught you something',
  'A problem you solved',
  'Something you own that makes life easier',
  'A kind thing someone did',
  'A kind thing you did',
  'A memory that makes you smile',
  'Something about the weather today',
  'A tool that helped you this week',
  'Something you are proud of this week',
  'A person you could thank today',
  'A habit that is working for you',
  'Something that surprised you',
  'A quiet moment you had',
  'Something you usually take for granted',
  'A challenge that made you stronger',
  'A smell or sound you like',
  'Something about where you live',
];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const pad = (n) => String(n).padStart(2, '0');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const monthKey = (d) => `m:${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dayNumber = (d) =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function clean(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [day, lines] of Object.entries(value))
    if (/^\d{2}$/u.test(day) && Array.isArray(lines))
      out[day] = [0, 1, 2].map((i) => (typeof lines[i] === 'string' ? lines[i].slice(0, 100) : ''));
  return out;
}

// Every month in storage, newest kept; months older than 18 months are removed.
const months = new Map();
try {
  const oldest = monthKey(new Date(today().getFullYear(), today().getMonth() - KEEP_MONTHS + 1, 1));
  for (const key of await dash.storage.keys()) {
    if (!MONTH.test(key)) continue;
    if (key < oldest) await dash.storage.remove(key);
    else months.set(key, clean(await dash.storage.get(key)));
  }
} catch (err) {
  dash.log('could not read the journal:', err.code ?? err);
}

let chosen = today();
let shown = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
let shift = 0;
const timers = {};

function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const value = months.get(key) ?? {};
    const done =
      Object.keys(value).length > 0 ? dash.storage.set(key, value) : dash.storage.remove(key);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const linesOn = (d) => months.get(monthKey(d))?.[pad(d.getDate())] ?? ['', '', ''];
const countOn = (d) => linesOn(d).filter((l) => l.trim() !== '').length;
const sameDay = (a, b) => a.getTime() === b.getTime();

function streaks() {
  const days = [];
  for (const [key, month] of months)
    for (const [day, lines] of Object.entries(month))
      if (lines.some((l) => l.trim() !== '')) {
        const [y, m] = key.slice(2).split('-').map(Number);
        days.push(dayNumber(new Date(y, m - 1, Number(day))));
      }
  days.sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i += 1) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  const set = new Set(days);
  let d = dayNumber(today());
  if (!set.has(d)) d -= 1;
  let current = 0;
  while (set.has(d)) {
    current += 1;
    d -= 1;
  }
  return { current, best, total: days.length };
}

function renderStats() {
  const s = streaks();
  $('streak').textContent = plural(s.current, 'day');
  $('best').textContent = plural(s.best, 'day');
  $('total').textContent = String(s.total);
}

function renderCal() {
  const now = today();
  $('mname').textContent = fmtMonth.format(shown);
  const oldest = new Date(now.getFullYear(), now.getMonth() - KEEP_MONTHS + 1, 1);
  $('prev').disabled = shown <= oldest;
  $('next').disabled =
    shown.getFullYear() === now.getFullYear() && shown.getMonth() === now.getMonth();
  const last = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
  const cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((t) => {
    const s = document.createElement('span');
    s.className = 'dow';
    s.textContent = t;
    return s;
  });
  for (let i = 0; i < (shown.getDay() + 6) % 7; i += 1) cells.push(document.createElement('span'));
  for (let day = 1; day <= last; day += 1) {
    const d = new Date(shown.getFullYear(), shown.getMonth(), day);
    const n = countOn(d);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(day);
    b.className = [n > 0 ? `l${n}` : '', sameDay(d, now) ? 'today' : ''].filter(Boolean).join(' ');
    b.disabled = d > now;
    b.setAttribute('aria-current', String(sameDay(d, chosen)));
    b.setAttribute(
      'aria-label',
      `${fmtLong.format(d)}: ${n === 0 ? 'nothing written' : plural(n, 'line')}`,
    );
    b.addEventListener('click', () => {
      pick(d);
      $(`l0`).focus();
    });
    cells.push(b);
  }
  $('cal').replaceChildren(...cells);
}

function renderEntry() {
  const now = today();
  $('dname').textContent = sameDay(chosen, now)
    ? `Today · ${fmtLong.format(chosen)}`
    : fmtLong.format(chosen);
  $('prompt').textContent =
    PROMPTS[(((dayNumber(chosen) + shift) % PROMPTS.length) + PROMPTS.length) % PROMPTS.length];
  const lines = linesOn(chosen);
  for (let i = 0; i < 3; i += 1) {
    const input = $(`l${i}`);
    if (document.activeElement !== input) input.value = lines[i];
    input.placeholder = i === 0 ? 'I am grateful for…' : '…and for…';
    input.parentElement.className = lines[i].trim() !== '' ? 'filled' : '';
  }
  $('back').hidden = sameDay(chosen, now);
}

function highlight(text, q) {
  const span = document.createElement('span');
  span.dataset.dashPrivate = '';
  const at = text.toLowerCase().indexOf(q);
  if (at < 0) {
    span.textContent = text;
    return span;
  }
  const mark = document.createElement('mark');
  mark.textContent = text.slice(at, at + q.length);
  span.append(text.slice(0, at), mark, text.slice(at + q.length));
  return span;
}

function renderResults(q) {
  const hits = [];
  for (const [key, month] of months)
    for (const [day, lines] of Object.entries(month))
      for (const line of lines)
        if (line.toLowerCase().includes(q)) {
          const [y, m] = key.slice(2).split('-').map(Number);
          hits.push({ d: new Date(y, m - 1, Number(day)), line });
        }
  hits.sort((a, b) => b.d.getTime() - a.d.getTime());
  $('rcount').textContent =
    hits.length === 0 ? `Nothing found for “${q}”` : `${plural(hits.length, 'line')} with “${q}”`;
  $('rlist').replaceChildren(
    ...hits.slice(0, 100).map(({ d, line }) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      const small = document.createElement('small');
      small.textContent = fmtShort.format(d);
      b.append(small, highlight(line, q));
      b.addEventListener('click', () => {
        $('q').value = '';
        pick(d);
        $('l0').focus();
      });
      li.append(b);
      return li;
    }),
  );
}

function render() {
  renderStats();
  renderCal();
  const q = String($('q').value).trim().toLowerCase();
  $('entry').hidden = q !== '';
  $('results').hidden = q === '';
  if (q !== '') renderResults(q);
  else renderEntry();
}

function pick(d) {
  chosen = d;
  shown = new Date(d.getFullYear(), d.getMonth(), 1);
  shift = 0;
  render();
}

for (let i = 0; i < 3; i += 1) {
  const input = $(`l${i}`);
  input.addEventListener('input', () => {
    const key = monthKey(chosen);
    const k = pad(chosen.getDate());
    const month = months.get(key) ?? {};
    const lines = [...linesOn(chosen)];
    lines[i] = String(input.value).slice(0, 100);
    const next = Object.fromEntries(Object.entries(month).filter(([d]) => d !== k));
    if (lines.some((l) => l.trim() !== '')) next[k] = lines;
    months.set(key, next);
    save(key);
    renderStats();
    renderCal();
    input.parentElement.className = lines[i].trim() !== '' ? 'filled' : '';
  });
}

$('q').addEventListener('input', () => render());
$('another').addEventListener('click', () => {
  shift += 1;
  renderEntry();
});
$('back').addEventListener('click', () => {
  pick(today());
  $('l0').focus();
});
$('prev').addEventListener('click', () => {
  shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1);
  renderCal();
});
$('next').addEventListener('click', () => {
  shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1);
  renderCal();
});

// A new day starts at midnight: move to it unless an older day is open.
function atMidnight() {
  setTimeout(
    () => {
      if (sameDay(chosen, addDays(today(), -1))) {
        for (let i = 0; i < 3; i += 1) $(`l${i}`).blur();
        pick(today());
      } else render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}
render();
atMidnight();
