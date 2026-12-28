// Warranties kept in dash.storage: each thing, the day it was bought and the warranty's length,
// listed by the day the warranty ends, with those ending within 60 days marked.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 100;
const SOON = 60;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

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
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (w) =>
        isObj(w) && str(w.name, 50) !== '' && typeof w.bought === 'string' && DATE.test(w.bought),
    )
    .map((w, i) => ({
      id: Number.isInteger(w.id) ? w.id : i + 1,
      name: str(w.name, 50),
      bought: w.bought,
      months: Number.isInteger(w.months) && w.months >= 1 && w.months <= 240 ? w.months : 24,
      store: str(w.store, 40),
    }))
    .slice(0, MAX);
}

let list = [];
try {
  list = clean(await dash.storage.get('warranties'));
} catch (err) {
  dash.log('could not read warranties:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('warranties', list).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const endOf = (w) => addMonths(parseDay(w.bought), w.months);
const left = (w) => between(today(), endOf(w));

function leftText(n) {
  if (n < 0) return `ended ${fmtDate.format(addDays(today(), n))}`;
  if (n === 0) return 'ends today';
  if (n === 1) return 'ends tomorrow';
  if (n < 60) return `${n} days left`;
  if (n < 730) return `${Math.round(n / 30.4)} months left`;
  return `${(n / 365.25).toFixed(1)} years left`;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function render() {
  const rows = list
    .map((w) => ({ w, n: left(w) }))
    .sort((a, b) => Number(a.n < 0) - Number(b.n < 0) || (a.n < 0 ? b.n - a.n : a.n - b.n));
  const soon = rows.filter((r) => r.n >= 0 && r.n <= SOON).length;
  const active = rows.filter((r) => r.n >= 0).length;
  $('sum').textContent = soon > 0 ? `${soon} ending soon` : `${active} active`;
  $('empty').hidden = rows.length > 0;
  $('list').replaceChildren(
    ...rows.map(({ w, n }) => {
      const li = el('li', n < 0 ? 'gone' : n <= SOON ? 'soon' : '');
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'del';
      x.textContent = '×';
      x.setAttribute('aria-label', `Delete ${w.name}`);
      x.addEventListener('click', () => {
        if (x.dataset.armed !== '1') {
          x.dataset.armed = '1';
          x.textContent = 'Sure?';
          setTimeout(() => {
            x.dataset.armed = '';
            x.textContent = '×';
          }, 3000);
          return;
        }
        list = list.filter((y) => y.id !== w.id);
        save();
        render();
      });
      const when = el('span', 'left', leftText(n));
      const sub = el(
        'span',
        'sub',
        [`until ${fmtDate.format(endOf(w))}`, w.store].filter(Boolean).join(' · '),
      );
      sub.dataset.dashPrivate = '';
      sub.title = `Bought ${fmtDate.format(parseDay(w.bought))}, ${w.months} months`;
      li.append(priv(el('span', 'name', w.name)), when, x, sub);
      return li;
    }),
  );
}

function openForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) {
    $('name').value = '';
    $('bought').value = dayKey(today());
    $('months').value = '24';
    $('store').value = '';
    $('name').focus();
  } else $('open').focus();
}
$('open').addEventListener('click', () => openForm(true));
$('cancel').addEventListener('click', () => openForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 50);
  const bought = String($('bought').value);
  const months = Math.round(Number($('months').value));
  if (name === '' || !DATE.test(bought) || !(months >= 1 && months <= 240)) return;
  if (list.length >= MAX) return;
  const id = Math.max(0, ...list.map((w) => w.id)) + 1;
  list.push({ id, name, bought, months, store: str($('store').value, 40) });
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

render();
atMidnight();
