// Birthdays in groups with gift ideas per person, kept in dash.storage: the next birthdays
// with days left and ages, a month calendar, and a panel to edit a person and their gifts.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BORN = /^(\d{4}|--)-?(\d{2})-(\d{2})$/u;
const MAX = 200;
const MAX_GIFTS = 300;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const pad = (n) => String(n).padStart(2, '0');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

function parts(date) {
  const m = BORN.exec(date);
  if (!m) return null;
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month > 11 || day < 1 || day > 31) return null;
  return { year: m[1] === '--' ? null : Number(m[1]), month, day };
}
function inYear(p, year) {
  const last = new Date(year, p.month + 1, 0).getDate();
  return new Date(year, p.month, Math.min(p.day, last));
}
function nextOf(p) {
  const now = today();
  const d = inYear(p, now.getFullYear());
  return d < now ? inYear(p, now.getFullYear() + 1) : d;
}

function groupsFrom(props) {
  const raw = Array.isArray(props.groups) ? props.groups : [];
  return [...new Set(raw.map((g) => str(String(g), 24)).filter((g) => g !== ''))].slice(0, 8);
}
function cleanPeople(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((p) => isObj(p) && str(p.name, 40) !== '' && parts(String(p.date)))
    .map((p, i) => ({
      id: Number.isFinite(p.id) ? p.id : i + 1,
      name: str(p.name, 40),
      date: String(p.date),
      group: str(p.group, 24),
    }))
    .slice(0, MAX);
}
function cleanGifts(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [id, list] of Object.entries(value))
    if (Array.isArray(list))
      out[id] = list
        .filter((g) => isObj(g) && str(g.t, 60) !== '')
        .map((g) => ({ t: str(g.t, 60), got: g.got === true }))
        .slice(0, 20);
  return out;
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let groups = groupsFrom(dash.props);
let people = cleanPeople(await read('people'));
let gifts = cleanGifts(await read('gifts'));
let view = 'next';
let filter = 'All';
let chosen = 0;
let month = new Date(today().getFullYear(), today().getMonth(), 1);
const timers = {};

function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    if (key === 'gifts') {
      const ids = new Set(people.map((p) => String(p.id)));
      gifts = Object.fromEntries(
        Object.entries(gifts).filter(([id, l]) => ids.has(id) && l.length > 0),
      );
    }
    dash.storage
      .set(key, key === 'gifts' ? gifts : people)
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

const shown = () => people.filter((p) => filter === 'All' || p.group === filter);
const giftsOf = (id) => gifts[String(id)] ?? [];
const openGifts = (id) => giftsOf(id).filter((g) => !g.got).length;

function info(person) {
  const p = parts(person.date);
  const d = nextOf(p);
  const days = Math.round((d.getTime() - today().getTime()) / 86400000);
  const age = p.year === null ? null : d.getFullYear() - p.year;
  return { p, d, days, age };
}

function pick(id) {
  chosen = id;
  render();
  $('name').focus();
}

function renderGroups() {
  const names = ['All', ...groups];
  if (!names.includes(filter)) filter = 'All';
  $('groups').replaceChildren(
    ...names.map((g) => {
      const b = btn(g, () => {
        filter = g;
        render();
      });
      b.setAttribute('aria-pressed', String(g === filter));
      return b;
    }),
  );
}

function renderList() {
  const rows = shown()
    .map((person) => ({ person, ...info(person) }))
    .sort((a, b) => a.days - b.days || a.person.name.localeCompare(b.person.name));
  $('list').replaceChildren(
    ...rows.map(({ person, d, days, age }) => {
      const li = el('li', days === 0 ? 'today' : days <= 7 ? 'week' : '');
      const b = btn('', () => pick(person.id));
      b.setAttribute('aria-current', String(person.id === chosen));
      const box = el('span', days === 0 ? 'days now' : 'days', days === 0 ? 'Today' : String(days));
      if (days > 0) box.append(el('small', '', days === 1 ? 'day' : 'days'));
      const ideas = openGifts(person.id);
      const tag =
        ideas > 0
          ? el('span', 'tag gift', `${ideas} idea${ideas === 1 ? '' : 's'}`)
          : el('span', 'tag', person.group || '');
      if (!person.group && ideas === 0) tag.hidden = true;
      const ageText = age === null ? '' : ` · turns ${age}`;
      b.append(
        box,
        priv(el('span', 'name', person.name)),
        tag,
        el('span', 'when', `${days === 0 ? 'Today' : fmt.format(d)}${ageText}`),
      );
      li.append(b);
      return li;
    }),
  );
}

function renderMonth() {
  const now = today();
  const first = month;
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  $('mname').textContent = fmtMonth.format(first);
  const byDay = new Map();
  for (const person of shown()) {
    const p = parts(person.date);
    if (p.month !== first.getMonth()) continue;
    const day = inYear(p, first.getFullYear()).getDate();
    byDay.set(day, [...(byDay.get(day) ?? []), person]);
  }
  const cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => el('span', 'dow', d));
  for (let i = 0; i < (first.getDay() + 6) % 7; i += 1) cells.push(el('span', ''));
  for (let day = 1; day <= last.getDate(); day += 1) {
    const d = new Date(first.getFullYear(), first.getMonth(), day);
    const here = byDay.get(day) ?? [];
    const isToday = d.getTime() === now.getTime();
    const cell = el(
      'div',
      ['d', isToday ? 'today' : '', here.length ? 'hit' : ''].filter(Boolean).join(' '),
      String(day),
    );
    for (const person of here) {
      const p = parts(person.date);
      const age = p.year === null ? '' : ` (${first.getFullYear() - p.year})`;
      cell.append(
        priv(
          btn(`${person.name}${age}`, () => pick(person.id), `${person.name}, ${fmt.format(d)}`),
        ),
      );
    }
    cells.push(cell);
  }
  $('cal').replaceChildren(...cells);
}

function renderPanel() {
  const person = people.find((p) => p.id === chosen);
  if (!person) chosen = 0;
  const g = $('group').value;
  $('group').replaceChildren(option('', 'No group'), ...groups.map((x) => option(x, x)));
  $('ftitle').textContent = person ? person.name : 'Add a person';
  $('submit').textContent = person ? 'Save' : 'Add';
  $('del').hidden = !person;
  $('gifts').hidden = !person;
  if (!person) {
    $('fsub').textContent = `${people.length} of ${MAX} people`;
    $('group').value = groups.includes(g) ? g : '';
    return;
  }
  const { p, d, days, age } = info(person);
  const left = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  $('fsub').textContent = `${age === null ? 'Birthday' : `Turns ${age}`} ${left}, ${fmt.format(d)}`;
  $('name').value = person.name;
  $('date').value = `${p.year ?? 2000}-${pad(p.month + 1)}-${pad(p.day)}`;
  $('noyear').checked = p.year === null;
  $('group').value = groups.includes(person.group) ? person.group : '';
  $('glist').replaceChildren(
    ...giftsOf(person.id).map((gift, i) => {
      const li = el('li', gift.got ? 'got' : '');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `g${i}`;
      box.checked = gift.got;
      box.addEventListener('change', () => {
        gift.got = box.checked;
        save('gifts');
        render();
        $(`g${i}`)?.focus();
      });
      const label = priv(el('label', '', gift.t));
      label.htmlFor = box.id;
      const x = btn(
        '×',
        () => {
          gifts[String(person.id)] = giftsOf(person.id).filter((y) => y !== gift);
          save('gifts');
          render();
          $('gtext').focus();
        },
        `Remove ${gift.t}`,
      );
      li.append(box, label, x);
      return li;
    }),
  );
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  renderGroups();
  $('list').hidden = view !== 'next';
  $('month').hidden = view !== 'month';
  $('empty').hidden = shown().length > 0 || view !== 'next';
  $('empty').textContent =
    people.length === 0 ? 'No birthdays yet. Add a person.' : 'No one in this group yet.';
  if (view === 'next') renderList();
  else renderMonth();
  renderPanel();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'next';
    render();
  });
$('prev').addEventListener('click', () => {
  month = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  render();
});
$('next').addEventListener('click', () => {
  month = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  render();
});
$('add').addEventListener('click', () => {
  chosen = 0;
  $('name').value = '';
  $('date').value = '';
  $('noyear').checked = false;
  render();
  $('name').focus();
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const value = String($('date').value);
  if (name === '' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return;
  const data = {
    name,
    date: $('noyear').checked ? `--${value.slice(5)}` : value,
    group: groups.includes($('group').value) ? $('group').value : '',
  };
  const person = people.find((p) => p.id === chosen);
  if (person) Object.assign(person, data);
  else if (people.length < MAX) {
    chosen = Math.max(0, ...people.map((p) => p.id)) + 1;
    people.push({ id: chosen, ...data });
  }
  save('people');
  render();
  $('gtext').focus();
});

$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  people = people.filter((p) => p.id !== chosen);
  chosen = 0;
  $('name').value = '';
  $('date').value = '';
  save('people');
  save('gifts');
  render();
  $('add').focus();
});

$('gform').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = str($('gtext').value, 60);
  if (t === '' || !chosen) return;
  const total = Object.values(gifts).reduce((n, l) => n + l.length, 0);
  if (total >= MAX_GIFTS || giftsOf(chosen).length >= 20) {
    $('gtext').value = '';
    $('gtext').placeholder = 'No room for more ideas';
    return;
  }
  gifts[String(chosen)] = [...giftsOf(chosen), { t, got: false }];
  $('gtext').value = '';
  save('gifts');
  render();
  $('gtext').focus();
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

dash.onProps((props) => {
  groups = groupsFrom(props);
  render();
});
render();
atMidnight();
