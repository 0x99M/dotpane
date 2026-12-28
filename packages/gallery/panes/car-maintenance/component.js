// Car services by distance and time: each service counts down from the reading and date it was
// last done, against the odometer reading you type in. Kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 20;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addMonths = (d, n) => {
  const out = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  return new Date(out.getFullYear(), out.getMonth(), Math.min(d.getDate(), last));
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const num = new Intl.NumberFormat('en-GB');
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const STARTER = [
  { name: 'Oil and filter', km: 15000, months: 12 },
  { name: 'Tyre rotation', km: 10000, months: 0 },
  { name: 'Air filter', km: 30000, months: 24 },
  { name: 'Brake fluid', km: 0, months: 24 },
  { name: 'Inspection', km: 0, months: 12 },
];

function cleanService(s, i) {
  return {
    id: Number.isInteger(s.id) ? s.id : i + 1,
    name: str(s.name, 40),
    km: int(s.km, 0, 500000) ?? 0,
    months: int(s.months, 0, 120) ?? 0,
    lastKm: int(s.lastKm, 0, 9999999),
    lastDate: typeof s.lastDate === 'string' && DATE.test(s.lastDate) ? s.lastDate : null,
    prev: isObj(s.prev)
      ? {
          lastKm: int(s.prev.lastKm, 0, 9999999),
          lastDate:
            typeof s.prev.lastDate === 'string' && DATE.test(s.prev.lastDate)
              ? s.prev.lastDate
              : null,
        }
      : null,
  };
}

function clean(value) {
  if (value === undefined) {
    // First run: a starter list with no history yet.
    return {
      odo: null,
      services: STARTER.map((s, i) => cleanService({ ...s, id: i + 1 }, i)),
    };
  }
  if (!isObj(value)) return { odo: null, services: [] };
  const list = Array.isArray(value.services) ? value.services : [];
  return {
    odo: int(value.odo, 0, 9999999),
    services: list
      .filter((s) => isObj(s) && str(s.name, 40) !== '')
      .map(cleanService)
      .slice(0, MAX),
  };
}

let props = dash.props;
let state = clean(undefined);
try {
  state = clean(await dash.storage.get('car'));
} catch (err) {
  dash.log('could not read the car:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('car', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const unit = () => (props.unit === 'miles' ? 'mi' : 'km');

// Distance and days left, either null when the service has no such interval or no record yet.
function status(s) {
  const kmLeft =
    s.km > 0 && s.lastKm !== null && state.odo !== null ? s.lastKm + s.km - state.odo : null;
  const daysLeft =
    s.months > 0 && s.lastDate !== null
      ? between(today(), addMonths(parseDay(s.lastDate), s.months))
      : null;
  const known = kmLeft !== null || daysLeft !== null;
  const late = (kmLeft !== null && kmLeft < 0) || (daysLeft !== null && daysLeft < 0);
  const soon =
    !late &&
    ((kmLeft !== null && kmLeft <= Math.max(500, s.km * 0.1)) ||
      (daysLeft !== null && daysLeft <= 30));
  // Share of the interval still left, for sorting: the smaller of the two.
  const shares = [];
  if (kmLeft !== null) shares.push(kmLeft / s.km);
  if (daysLeft !== null) shares.push(daysLeft / (s.months * 30.4));
  return { kmLeft, daysLeft, known, late, soon, share: known ? Math.min(...shares) : 2 };
}

function timeText(days) {
  const n = Math.abs(days);
  if (n >= 60) return `${Math.round(n / 30.4)} mo`;
  return `${n} day${n === 1 ? '' : 's'}`;
}

function whenText(s, st) {
  if (!st.known) {
    if (s.km > 0 && s.lastKm !== null && state.odo === null) return 'Save the odometer reading';
    return 'No record yet · press Done after the next one';
  }
  const parts = [];
  if (st.kmLeft !== null)
    parts.push(
      st.kmLeft < 0
        ? `${num.format(-st.kmLeft)} ${unit()} over`
        : `${num.format(st.kmLeft)} ${unit()} left`,
    );
  if (st.daysLeft !== null)
    parts.push(
      st.daysLeft < 0
        ? `${timeText(st.daysLeft)} late`
        : st.daysLeft === 0
          ? 'due today'
          : `${timeText(st.daysLeft)} left`,
    );
  return parts.join(' · ');
}

function everyText(s) {
  const parts = [];
  if (s.km > 0) parts.push(`${num.format(s.km)} ${unit()}`);
  if (s.months > 0) parts.push(`${s.months} mo`);
  return parts.length > 0 ? `every ${parts.join(' or ')}` : 'once';
}

function done(s) {
  const key = dayKey(today());
  if (s.lastDate === key && s.prev) {
    s.lastKm = s.prev.lastKm;
    s.lastDate = s.prev.lastDate;
    s.prev = null;
  } else {
    s.prev = { lastKm: s.lastKm, lastDate: s.lastDate };
    s.lastDate = key;
    s.lastKm = state.odo ?? s.lastKm;
  }
  save();
  render();
  $(`d${s.id}`)?.focus();
}

function del(s, b) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = '×';
    }, 3000);
    return;
  }
  state.services = state.services.filter((x) => x.id !== s.id);
  save();
  render();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['name'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}

function render() {
  $('car').textContent = str(props.car, 40) || 'My car';
  for (const u of document.querySelectorAll('.unit')) u.textContent = unit();
  if (document.activeElement !== $('odo'))
    $('odo').value = state.odo === null ? '' : String(state.odo);

  const key = dayKey(today());
  const rows = state.services
    .map((s) => ({ s, st: status(s) }))
    .sort((a, b) => a.st.share - b.st.share || a.s.name.localeCompare(b.s.name));
  const due = rows.filter((r) => r.st.late).length;
  const soon = rows.filter((r) => r.st.soon).length;
  $('due').textContent = due > 0 ? `${due} overdue` : soon > 0 ? `${soon} due soon` : 'all fine';
  $('empty').hidden = rows.length > 0;

  $('list').replaceChildren(
    ...rows.map(({ s, st }) => {
      const li = el('li', st.late ? 'late' : st.soon ? 'soon' : '');
      const name = el('span', 'name', s.name);
      name.title = everyText(s);
      const isDone = s.lastDate === key && s.prev !== null;
      const b = document.createElement('button');
      b.type = 'button';
      b.id = `d${s.id}`;
      b.className = 'done';
      b.textContent = isDone ? '✓' : 'Done';
      b.setAttribute('aria-pressed', String(isDone));
      b.setAttribute('aria-label', isDone ? `Undo ${s.name} done today` : `${s.name} done today`);
      b.addEventListener('click', () => done(s));
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'del';
      x.textContent = '×';
      x.setAttribute('aria-label', `Delete ${s.name}`);
      x.addEventListener('click', () => del(s, x));
      const last = s.lastDate
        ? `last ${fmtDate.format(parseDay(s.lastDate))}${s.lastKm !== null ? ` at ${num.format(s.lastKm)} ${unit()}` : ''}`
        : '';
      const when = el('span', 'when', whenText(s, st));
      when.title = [everyText(s), last].filter(Boolean).join(', ');
      li.append(name, b, x, when);
      return li;
    }),
  );
}

$('odoform').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = int(Number($('odo').value), 0, 9999999);
  if (v === null) return;
  state.odo = v;
  save();
  $('odo').blur();
  render();
});

function openForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) {
    $('name').value = '';
    $('km').value = '';
    $('months').value = '12';
    $('name').focus();
  } else $('open').focus();
}
$('open').addEventListener('click', () => openForm(true));
$('cancel').addEventListener('click', () => openForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const km = int(Number($('km').value || 0), 0, 500000) ?? 0;
  const months = int(Number($('months').value || 0), 0, 120) ?? 0;
  if (name === '' || state.services.length >= MAX) return;
  const id = Math.max(0, ...state.services.map((s) => s.id)) + 1;
  state.services.push(
    cleanService({ id, name, km, months, lastKm: state.odo, lastDate: dayKey(today()) }, id),
  );
  save();
  openForm(false);
  render();
});

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((p) => {
  props = p;
  render();
});
render();
atMidnight();
