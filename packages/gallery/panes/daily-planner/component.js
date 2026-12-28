// A one-day planner kept in dash.storage: today's top three priorities with ticks, and a timed
// schedule that marks the item happening now. Each day has its own page, kept for 60 days.
const topList = document.getElementById('top');
const itemList = document.getElementById('items');
const timeInput = /** @type {HTMLInputElement} */ (document.getElementById('time'));
const whatInput = /** @type {HTMLInputElement} */ (document.getElementById('what'));
const KEEP_DAYS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;
const PLACEHOLDERS = ['Most important', 'Second', 'Third'];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const nowHm = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

let twelve = dash.props.clock === '12-hour';

function showTime(hm) {
  if (!twelve) return hm;
  const [h, m] = hm.split(':').map(Number);
  return `${String(((h + 11) % 12) + 1)}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}

// Stored data comes back as whatever was saved; keep only well-formed pages.
function cleanDay(value) {
  const v = value !== null && typeof value === 'object' ? value : {};
  const top = Array.from({ length: 3 }, (_, i) => {
    const t = Array.isArray(v.top) ? v.top[i] : null;
    return {
      text: t && typeof t.text === 'string' ? t.text.slice(0, 80) : '',
      done: Boolean(t && t.done === true),
    };
  });
  const items = (Array.isArray(v.items) ? v.items : [])
    .filter((i) => i && typeof i.text === 'string' && TIME.test(i.time))
    .map((i) => ({ time: i.time, text: i.text.slice(0, 80) }))
    .slice(0, 40);
  return { top, items };
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, day] of Object.entries(value)) if (DATE.test(key)) out[key] = cleanDay(day);
  return out;
}

let days = {};
try {
  days = clean(await dash.storage.get('days'));
} catch (err) {
  dash.log('could not read the planner:', err.code ?? err);
}
let key = dayKey(new Date());
let timer;

const page = () => (days[key] ??= cleanDay(null));

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    days = Object.fromEntries(
      Object.entries(days).filter(
        ([k, d]) =>
          k === key || (k >= oldest && (d.items.length > 0 || d.top.some((t) => t.text !== ''))),
      ),
    );
    dash.storage.set('days', days).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function renderScore() {
  const filled = page().top.filter((t) => t.text !== '');
  const done = filled.filter((t) => t.done).length;
  document.getElementById('score').textContent =
    filled.length > 0 ? `${String(done)} of ${String(filled.length)} done` : '';
}

// The three priority rows are built once a day so typing never loses focus.
function renderTop() {
  topList.replaceChildren(
    ...page().top.map((t, i) => {
      const li = document.createElement('li');
      li.classList.toggle('done', t.done);
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'tick';
      tick.setAttribute('aria-pressed', String(t.done));
      tick.setAttribute('aria-label', `Priority ${String(i + 1)} done`);
      tick.textContent = t.done ? '✓' : String(i + 1);
      tick.addEventListener('click', () => {
        t.done = !t.done;
        tick.setAttribute('aria-pressed', String(t.done));
        tick.textContent = t.done ? '✓' : String(i + 1);
        li.classList.toggle('done', t.done);
        renderScore();
        save();
      });
      const input = document.createElement('input');
      input.maxLength = 80;
      input.value = t.text;
      input.placeholder = PLACEHOLDERS[i];
      input.setAttribute('aria-label', `Priority ${String(i + 1)}`);
      input.addEventListener('input', () => {
        t.text = input.value;
        renderScore();
        save();
      });
      li.append(tick, input);
      return li;
    }),
  );
  renderScore();
}

function renderItems() {
  const items = page().items;
  const hm = nowHm();
  // The current item is the last one that has started.
  let current = -1;
  items.forEach((item, i) => {
    if (item.time <= hm) current = i;
  });
  document.getElementById('empty').hidden = items.length > 0;
  itemList.hidden = items.length === 0;
  itemList.replaceChildren(
    ...items.map((item, i) => {
      const li = document.createElement('li');
      if (i === current) li.className = 'now';
      else if (i < current) li.className = 'past';
      const time = document.createElement('time');
      time.textContent = showTime(item.time);
      const text = document.createElement('span');
      text.className = 'text';
      text.textContent = item.text;
      text.title = item.text;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${item.text}`);
      del.addEventListener('click', () => {
        page().items = items.filter((x) => x !== item);
        save();
        renderItems();
        whatInput.focus();
      });
      li.append(time, text, del);
      if (i === current) li.setAttribute('aria-current', 'time');
      return li;
    }),
  );
}

function renderAll() {
  key = dayKey(new Date());
  document.getElementById('day').textContent = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date());
  renderTop();
  renderItems();
}

document.getElementById('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = whatInput.value.trim();
  const time = timeInput.value;
  if (text === '' || !TIME.test(time)) {
    whatInput.focus();
    return;
  }
  const items = page().items;
  if (items.length >= 40) return;
  items.push({ time, text: text.slice(0, 80) });
  items.sort((a, b) => a.time.localeCompare(b.time));
  whatInput.value = '';
  save();
  renderItems();
  whatInput.focus();
});

// Move the "now" mark each minute, and start a new page when the date changes.
function tick() {
  if (dayKey(new Date()) !== key) renderAll();
  else renderItems();
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
}

dash.onProps((props) => {
  twelve = props.clock === '12-hour';
  renderItems();
});
renderAll();
setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
