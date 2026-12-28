// Food in the fridge, freezer and cupboard with its use-by date, soonest first. Items are kept
// in dash.storage; Used takes one off the list.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const PLACES = ['Fridge', 'Freezer', 'Cupboard'];
const MAX = 80;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

// Stored data comes back as whatever was saved; keep only well-formed items.
function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => isObj(x) && str(x.name, 40) !== '')
    .map((x, i) => ({
      id: Number.isFinite(x.id) ? x.id : i + 1,
      name: str(x.name, 40),
      where: PLACES.includes(x.where) ? x.where : 'Cupboard',
      date: typeof x.date === 'string' && DATE.test(x.date) ? x.date.slice(0, 10) : '',
    }))
    .slice(0, MAX);
}

const soonOf = (props) => {
  const n = Math.round(Number(props.soonDays));
  return n >= 1 && n <= 30 ? n : 3;
};

let soon = soonOf(dash.props);
let items = [];
try {
  items = clean(await dash.storage.get('items'));
} catch (err) {
  dash.log('could not read items:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('items', items).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Days until the use-by date; food without a date sorts last.
const left = (x) => (x.date ? between(today(), parseDay(x.date)) : Infinity);

function dateText(x) {
  const n = left(x);
  if (n === Infinity) return 'no date';
  if (n < 0) return `past date, ${plural(-n, 'day')} ago`;
  if (n === 0) return 'use today';
  if (n === 1) return 'use by tomorrow';
  if (n <= 14) return `use in ${n} days`;
  return `use by ${fmtDay.format(parseDay(x.date))}`;
}

function render(focusId) {
  const sorted = [...items].sort((a, b) => left(a) - left(b) || a.name.localeCompare(b.name));
  let past = 0;
  let near = 0;
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  $('list').replaceChildren(
    ...sorted.map((x, at) => {
      const n = left(x);
      if (n < 0) past += 1;
      else if (n <= soon) near += 1;
      const li = document.createElement('li');
      li.className = n < 0 ? 'past' : n <= soon ? 'soon' : '';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = x.name;
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = `${x.where} · ${dateText(x)}`;
      const used = document.createElement('button');
      used.type = 'button';
      used.className = 'used';
      used.textContent = 'Used';
      used.setAttribute('aria-label', `${x.name} used up`);
      used.addEventListener('click', () => {
        items = items.filter((y) => y.id !== x.id);
        save();
        render(sorted[at + 1]?.id ?? sorted[at - 1]?.id);
      });
      if (x.id === focusId) focus = used;
      li.append(name, used, sub);
      return li;
    }),
  );
  $('empty').hidden = items.length > 0;
  const parts = [];
  if (past > 0) parts.push(`${past} past date`);
  if (near > 0) parts.push(`${near} use soon`);
  $('score').textContent = parts.length > 0 ? parts.join(' · ') : plural(items.length, 'item');
  focus?.focus();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  if (name === '' || items.length >= MAX) return;
  const date = String($('date').value);
  const id = Math.max(0, ...items.map((x) => x.id)) + 1;
  items.push({ id, name, where: String($('where').value), date: DATE.test(date) ? date : '' });
  save();
  $('name').value = '';
  $('date').value = '';
  render();
  $('name').focus();
});

// Draw again just after midnight, so the days left stay right on a pane left open.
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
  soon = soonOf(props);
  render();
});
render();
atMidnight();
