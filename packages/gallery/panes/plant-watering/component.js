// Plants kept in dash.storage with how often they need water and when they last had it.
// Sorted by when each is due; Water sets the last day to today (press again to undo).
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 60;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const date = (v) => (typeof v === 'string' && DATE.test(v) ? v : '');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((p) => isObj(p) && typeof p.name === 'string' && p.name.trim() !== '' && date(p.last))
    .map((p, i) => ({
      id: Number.isFinite(p.id) ? p.id : i + 1,
      name: p.name.trim().slice(0, 40),
      every: Number.isInteger(p.every) ? Math.min(Math.max(p.every, 1), 90) : 7,
      last: p.last,
      prev: date(p.prev),
    }))
    .slice(0, MAX);
}

let plants = [];
try {
  plants = clean(await dash.storage.get('plants'));
} catch (err) {
  dash.log('could not read plants:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('plants', plants).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const daysLeft = (p) =>
  Math.round((addDays(parseDay(p.last), p.every).getTime() - today().getTime()) / 86400000);

function render(focusId) {
  const key = dayKey(today());
  const rows = plants.map((p) => ({ p, left: daysLeft(p) })).sort((a, b) => a.left - b.left);
  const due = rows.filter((r) => r.left <= 0).length;
  $('due').textContent = due > 0 ? `${due} to water` : plants.length > 0 ? 'All watered' : '';
  $('empty').hidden = plants.length > 0;
  /** @type {HTMLButtonElement | undefined} */
  let target;
  $('list').replaceChildren(
    ...rows.map(({ p, left }) => {
      const li = document.createElement('li');
      li.className = left < 0 ? 'late' : left === 0 ? 'today' : '';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = p.name;
      name.title = `${p.name}, every ${plural(p.every, 'day')}`;
      const when = document.createElement('span');
      when.className = 'when';
      const done = p.last === key;
      when.textContent = done
        ? `Watered today · next in ${plural(left, 'day')}`
        : left < 0
          ? `${plural(-left, 'day')} late`
          : left === 0
            ? 'Water today'
            : left === 1
              ? 'Tomorrow'
              : `In ${left} days`;
      const water = document.createElement('button');
      water.type = 'button';
      water.className = 'water';
      water.textContent = done ? 'Done' : 'Water';
      water.setAttribute('aria-pressed', String(done));
      water.setAttribute('aria-label', done ? `Undo watering ${p.name}` : `Water ${p.name}`);
      water.addEventListener('click', () => {
        if (done && p.prev) {
          p.last = p.prev;
          p.prev = '';
        } else if (!done) {
          p.prev = p.last;
          p.last = key;
        }
        save();
        render(p.id);
      });
      if (focusId === p.id) target = water;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${p.name}`);
      del.addEventListener('click', () => {
        if (del.dataset.armed === '1') {
          plants = plants.filter((x) => x !== p);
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
      li.append(name, water, del, when);
      return li;
    }),
  );
  target?.focus();
}

function showForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) {
    $('last').value = dayKey(today());
    $('name').focus();
  } else $('open').focus();
}
$('open').addEventListener('click', () => showForm(true));
$('cancel').addEventListener('click', () => showForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = String($('name').value).trim().slice(0, 40);
  const every = Math.round(Number($('every').value));
  const last = String($('last').value);
  if (name === '' || !(every >= 1 && every <= 90) || !DATE.test(last) || plants.length >= MAX)
    return;
  plants.push({ id: Math.max(0, ...plants.map((p) => p.id)) + 1, name, every, last, prev: '' });
  $('name').value = '';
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
