// Birthdays kept in dash.storage as YYYY-MM-DD, or --MM-DD when the year is unknown. Lists
// them by the next birthday with the days left and the age turned.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BORN = /^(\d{4}|--)-?(\d{2})-(\d{2})$/u;
const MAX = 200;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

// { year (or null), month (0-11), day }, or null for a value that is not a birthday.
function parts(date) {
  const m = BORN.exec(date);
  if (!m) return null;
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month > 11 || day < 1 || day > 31) return null;
  return { year: m[1] === '--' ? null : Number(m[1]), month, day };
}
// The birthday in a given year; 29 February falls on the 28th in other years.
function inYear(p, year) {
  const last = new Date(year, p.month + 1, 0).getDate();
  return new Date(year, p.month, Math.min(p.day, last));
}
function next(p) {
  const now = today();
  const d = inYear(p, now.getFullYear());
  return d < now ? inYear(p, now.getFullYear() + 1) : d;
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (p) =>
        isObj(p) && typeof p.name === 'string' && p.name.trim() !== '' && parts(String(p.date)),
    )
    .map((p, i) => ({
      id: Number.isFinite(p.id) ? p.id : i + 1,
      name: p.name.trim().slice(0, 40),
      date: String(p.date),
    }))
    .slice(0, MAX);
}

let people = [];
try {
  people = clean(await dash.storage.get('people'));
} catch (err) {
  dash.log('could not read birthdays:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('people', people).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render() {
  const now = today();
  const rows = people
    .map((person) => {
      const p = parts(person.date);
      const d = next(p);
      const days = Math.round((d.getTime() - now.getTime()) / 86400000);
      return { person, p, d, days };
    })
    .sort((a, b) => a.days - b.days || a.person.name.localeCompare(b.person.name));
  const week = rows.filter((r) => r.days <= 7).length;
  $('soon').textContent =
    week > 0 ? `${week} this week` : people.length > 0 ? `${people.length} people` : '';
  $('empty').hidden = people.length > 0;
  $('list').replaceChildren(
    ...rows.map(({ person, p, d, days }) => {
      const li = document.createElement('li');
      li.className = days === 0 ? 'today' : days <= 7 ? 'week' : '';
      const box = document.createElement('span');
      box.className = days === 0 ? 'days now' : 'days';
      box.textContent = days === 0 ? 'Today' : String(days);
      if (days > 0) {
        const small = document.createElement('small');
        small.textContent = days === 1 ? 'day' : 'days';
        box.append(small);
      }
      box.setAttribute(
        'aria-label',
        days === 0 ? 'Today' : `In ${days} day${days === 1 ? '' : 's'}`,
      );
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = person.name;
      name.dataset.dashPrivate = '';
      name.title = person.name;
      const when = document.createElement('span');
      when.className = 'when';
      const age = p.year === null ? '' : ` · turns ${d.getFullYear() - p.year}`;
      when.textContent = days === 0 ? `Today${age}` : `${fmt.format(d)}${age}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${person.name}`);
      del.addEventListener('click', () => {
        if (del.dataset.armed === '1') {
          people = people.filter((x) => x !== person);
          save();
          render();
          $('open').focus();
          return;
        }
        del.dataset.armed = '1';
        del.textContent = 'Remove?';
        setTimeout(() => {
          del.dataset.armed = '';
          del.textContent = '×';
        }, 3000);
      });
      li.append(box, name, del, when);
      return li;
    }),
  );
}

function showForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) $('name').focus();
  else $('open').focus();
}
$('open').addEventListener('click', () => showForm(true));
$('cancel').addEventListener('click', () => showForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = String($('name').value).trim().slice(0, 40);
  const value = String($('date').value);
  if (name === '' || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || people.length >= MAX) return;
  const date = $('noyear').checked ? `--${value.slice(5)}` : value;
  people.push({ id: Math.max(0, ...people.map((x) => x.id)) + 1, name, date });
  $('name').value = '';
  $('date').value = '';
  $('noyear').checked = false;
  save();
  render();
  showForm(false);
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
render();
atMidnight();
