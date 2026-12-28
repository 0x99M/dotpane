// A week planner kept in dash.storage: each day has a top three, a timed schedule and a note.
// The week is listed at a glance, and open priorities from an earlier day can be carried over.
const dayList = document.getElementById('days');
const topList = document.getElementById('top');
const itemList = document.getElementById('items');
const carryButton = /** @type {HTMLButtonElement} */ (document.getElementById('carry'));
const timeInput = /** @type {HTMLInputElement} */ (document.getElementById('time'));
const whatInput = /** @type {HTMLInputElement} */ (document.getElementById('what'));
const notes = /** @type {HTMLTextAreaElement} */ (document.getElementById('notes'));
const KEEP_DAYS = 120;
const LOOK_BACK = 7; // carry over from at most a week ago
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;
const PLACEHOLDERS = ['Most important', 'Second', 'Third'];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const nowHm = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtShort = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});
const fmtDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

let twelve = dash.props.clock === '12-hour';
let sundayFirst = dash.props.weekStart === 'Sunday';

function showTime(hm) {
  if (!twelve) return hm;
  const [h, m] = hm.split(':').map(Number);
  return `${String(((h + 11) % 12) + 1)}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}

function cleanDay(value) {
  const v = value !== null && typeof value === 'object' ? value : {};
  const top = Array.from({ length: 3 }, (_, i) => {
    const t = Array.isArray(v.top) ? v.top[i] : null;
    const ok = t !== null && typeof t === 'object';
    return {
      text: ok && typeof t.text === 'string' ? t.text.slice(0, 80) : '',
      done: ok && t.done === true,
      moved: ok && t.moved === true,
      carried: ok && Number.isInteger(t.carried) ? Math.min(Math.max(t.carried, 0), 99) : 0,
    };
  });
  const items = (Array.isArray(v.items) ? v.items : [])
    .filter((i) => i && typeof i.text === 'string' && TIME.test(i.time))
    .map((i) => ({ time: i.time, text: i.text.slice(0, 80) }))
    .slice(0, 40);
  const note = typeof v.notes === 'string' ? v.notes.slice(0, 600) : '';
  return { top, items, notes: note };
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, day] of Object.entries(value)) if (DATE.test(key)) out[key] = cleanDay(day);
  return out;
}

const isEmpty = (d) =>
  d.items.length === 0 && d.notes.trim() === '' && d.top.every((t) => t.text === '');

let days = {};
try {
  days = clean(await dash.storage.get('days'));
} catch (err) {
  dash.log('could not read the planner:', err.code ?? err);
}
let todayKey = dayKey(new Date());
let selected = todayKey;
let timer;

const pageOf = (k) => (days[k] ??= cleanDay(null));
const page = () => pageOf(selected);

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    days = Object.fromEntries(
      Object.entries(days).filter(([k, d]) => k === selected || (k >= oldest && !isEmpty(d))),
    );
    dash.storage.set('days', days).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function weekStartOf(key) {
  const d = fromKey(key);
  const back = sundayFirst ? d.getDay() : (d.getDay() + 6) % 7;
  return addDays(d, -back);
}

const weekKeys = () => {
  const start = weekStartOf(selected);
  return Array.from({ length: 7 }, (_, i) => dayKey(addDays(start, i)));
};

// The most recent earlier day with open priorities, and those priorities.
function carrySource() {
  const start = fromKey(selected);
  for (let i = 1; i <= LOOK_BACK; i += 1) {
    const k = dayKey(addDays(start, -i));
    const d = days[k];
    if (!d) continue;
    const open = d.top.filter((t) => t.text.trim() !== '' && !t.done && !t.moved);
    if (open.length > 0) return { key: k, open };
  }
  return null;
}

function renderWeek() {
  const keys = weekKeys();
  const first = fromKey(keys[0]);
  const last = fromKey(keys[6]);
  document.getElementById('week').textContent = keys.includes(todayKey)
    ? 'This week'
    : `${fmtDate.format(first)} – ${fmtDate.format(last)}`;
  let set = 0;
  let done = 0;
  let scheduled = 0;
  dayList.replaceChildren(
    ...keys.map((k) => {
      const d = days[k] ?? cleanDay(null);
      const li = document.createElement('li');
      if (k === todayKey) li.className = 'today';
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(k === selected));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = fmtShort.format(fromKey(k));
      const firstOpen = d.top.find((t) => t.text !== '' && !t.done && !t.moved);
      const filled = d.top.filter((t) => t.text !== '' && !t.moved);
      const doneHere = filled.filter((t) => t.done).length;
      set += filled.length;
      done += doneHere;
      scheduled += d.items.length;
      const head = document.createElement('span');
      head.className = 'first';
      if (firstOpen) head.textContent = firstOpen.text;
      else if (filled.length > 0) head.textContent = 'All done';
      else {
        head.textContent = 'No plan';
        head.classList.add('none');
      }
      const date = document.createElement('span');
      date.className = 'meta';
      date.textContent = fmtDate.format(fromKey(k));
      const dots = document.createElement('span');
      dots.className = 'dots';
      for (const t of d.top) {
        const dot = document.createElement('span');
        dot.className = t.done ? 'dot done' : t.text !== '' && !t.moved ? 'dot set' : 'dot';
        dots.append(dot);
      }
      const meta = document.createElement('span');
      meta.className = 'meta sub';
      meta.textContent = [
        d.items.length > 0 ? `${String(d.items.length)} scheduled` : '',
        d.notes.trim() !== '' ? 'note' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      b.append(name, head, date, dots, meta);
      b.setAttribute(
        'aria-label',
        `${fmtLong.format(fromKey(k))}: ${String(doneHere)} of ${String(filled.length)} priorities done, ${String(d.items.length)} scheduled`,
      );
      b.addEventListener('click', () => select(k));
      li.append(b);
      return li;
    }),
  );
  document.getElementById('score').textContent =
    set > 0
      ? `${String(done)} of ${String(set)} priorities done · ${String(scheduled)} scheduled`
      : `${String(scheduled)} scheduled`;
}

function renderCarry() {
  const free = page().top.filter((t) => t.text.trim() === '').length;
  const source = selected >= todayKey ? carrySource() : null;
  carryButton.hidden = !source || free === 0;
  if (source) {
    const n = Math.min(free, source.open.length);
    carryButton.textContent = `Carry ${String(n)} from ${fmtShort.format(fromKey(source.key))}`;
  }
}

function renderTop() {
  topList.replaceChildren(
    ...page().top.map((t, i) => {
      const li = document.createElement('li');
      li.classList.toggle('done', t.done);
      li.classList.toggle('moved', t.moved);
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'tick';
      const paint = () => {
        tick.setAttribute('aria-pressed', String(t.done));
        tick.textContent = t.done ? '✓' : String(i + 1);
        li.classList.toggle('done', t.done);
      };
      paint();
      tick.setAttribute('aria-label', `Priority ${String(i + 1)} done`);
      tick.disabled = t.moved;
      tick.addEventListener('click', () => {
        t.done = !t.done;
        paint();
        renderWeek();
        save();
      });
      const input = document.createElement('input');
      input.maxLength = 80;
      input.value = t.text;
      input.placeholder = PLACEHOLDERS[i];
      input.readOnly = t.moved;
      input.setAttribute('aria-label', `Priority ${String(i + 1)}`);
      input.addEventListener('input', () => {
        t.text = input.value;
        if (input.value === '') t.carried = 0;
        renderWeek();
        renderCarry();
        save();
      });
      const tag = document.createElement('span');
      tag.className = 'tag';
      if (t.moved) tag.textContent = 'moved';
      else if (t.carried > 0) {
        tag.textContent = `↻ ${String(t.carried)}`;
        tag.title = `Carried over ${String(t.carried)} time${t.carried === 1 ? '' : 's'}`;
      }
      li.append(tick, input, tag);
      return li;
    }),
  );
  renderCarry();
}

function renderItems() {
  const items = page().items;
  const hm = nowHm();
  let current = -1;
  if (selected === todayKey)
    items.forEach((item, i) => {
      if (item.time <= hm) current = i;
    });
  const pastDay = selected < todayKey;
  document.getElementById('empty').hidden = items.length > 0;
  itemList.hidden = items.length === 0;
  itemList.replaceChildren(
    ...items.map((item, i) => {
      const li = document.createElement('li');
      if (i === current) {
        li.className = 'now';
        li.setAttribute('aria-current', 'time');
      } else if (pastDay || i < current) li.className = 'past';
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
        renderWeek();
        whatInput.focus();
      });
      li.append(time, text, del);
      return li;
    }),
  );
}

function renderDay() {
  document.getElementById('sel').textContent =
    selected === todayKey
      ? `Today · ${fmtLong.format(fromKey(selected))}`
      : fmtLong.format(fromKey(selected));
  notes.value = page().notes;
  renderTop();
  renderItems();
}

function select(k) {
  selected = k;
  renderWeek();
  renderDay();
}

carryButton.addEventListener('click', () => {
  const source = carrySource();
  if (!source) return;
  const slots = page().top.filter((t) => t.text.trim() === '');
  source.open.slice(0, slots.length).forEach((from, i) => {
    Object.assign(slots[i], {
      text: from.text,
      done: false,
      moved: false,
      carried: from.carried + 1,
    });
    from.moved = true;
  });
  save();
  renderWeek();
  renderDay();
});

notes.addEventListener('input', () => {
  page().notes = notes.value;
  renderWeek();
  save();
});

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
  renderWeek();
  whatInput.focus();
});

const shiftWeek = (n) => select(dayKey(addDays(fromKey(selected), n * 7)));
document.getElementById('prev').addEventListener('click', () => shiftWeek(-1));
document.getElementById('next').addEventListener('click', () => shiftWeek(1));
document.getElementById('today').addEventListener('click', () => select(todayKey));

// Each minute: move the "now" mark; after midnight, follow the new day if today was chosen.
function tick() {
  const k = dayKey(new Date());
  if (k !== todayKey) {
    const follow = selected === todayKey;
    todayKey = k;
    if (follow) selected = k;
    renderWeek();
    renderDay();
  } else if (selected === todayKey) renderItems();
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
}

dash.onProps((props) => {
  twelve = props.clock === '12-hour';
  sundayFirst = props.weekStart === 'Sunday';
  renderWeek();
  renderItems();
});
select(todayKey);
setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
