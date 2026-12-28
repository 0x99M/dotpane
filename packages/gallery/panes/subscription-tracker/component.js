// Subscriptions kept in dash.storage: price, billing cycle and next renewal. Shows the monthly
// and yearly total and the list by next renewal, moving past renewal dates on by one cycle.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 60;
const PER_MONTH = { week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };
const CYCLE = { week: 'week', month: 'month', quarter: 'quarter', year: 'year' };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
// Months on from a date, keeping its day where the month has it (31 Jan -> 28 Feb -> 31 Mar).
function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}
// The first renewal on or after today.
function nextRenewal(sub) {
  const start = parseDay(sub.next);
  const now = today();
  let d = start;
  for (let k = 1; d < now && k < 5000; k += 1) {
    if (sub.cycle === 'week') d = addDays(start, 7 * k);
    else d = addMonths(start, k * (sub.cycle === 'year' ? 12 : sub.cycle === 'quarter' ? 3 : 1));
  }
  return d;
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (s) =>
        isObj(s) &&
        typeof s.name === 'string' &&
        s.name.trim() !== '' &&
        Number.isFinite(s.cost) &&
        s.cost >= 0 &&
        typeof s.next === 'string' &&
        DATE.test(s.next),
    )
    .map((s, i) => ({
      id: Number.isFinite(s.id) ? s.id : i + 1,
      name: s.name.trim().slice(0, 40),
      cost: s.cost,
      cycle: CYCLE[s.cycle] ?? 'month',
      next: s.next,
    }))
    .slice(0, MAX);
}

let currency = String(dash.props.currency ?? 'USD');
let subs = [];
try {
  subs = clean(await dash.storage.get('subs'));
} catch (err) {
  dash.log('could not read subscriptions:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('subs', subs).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function money(n) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}
const fmtDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const LABEL = { week: 'a week', month: 'a month', quarter: 'a quarter', year: 'a year' };

function when(d) {
  const days = Math.round((d.getTime() - today().getTime()) / 86400000);
  if (days === 0) return 'Renews today';
  if (days === 1) return 'Renews tomorrow';
  return `Renews in ${days} days · ${fmtDate.format(d)}`;
}

function render() {
  const rows = subs
    .map((s) => ({ s, d: nextRenewal(s) }))
    .sort((a, b) => a.d.getTime() - b.d.getTime());
  const monthly = subs.reduce((n, s) => n + s.cost * PER_MONTH[s.cycle], 0);
  $('month').textContent = money(monthly);
  $('year').textContent =
    subs.length > 0
      ? `${money(monthly * 12)} a year · ${subs.length} subscription${subs.length === 1 ? '' : 's'}`
      : '';
  $('empty').hidden = subs.length > 0;
  const soon = dayKey(addDays(today(), 7));
  $('list').replaceChildren(
    ...rows.map(({ s, d }) => {
      const li = document.createElement('li');
      if (dayKey(d) <= soon) li.className = 'soon';
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = s.name;
      name.title = s.name;
      const cost = document.createElement('span');
      cost.dataset.dashPrivate = '';
      cost.className = 'cost';
      cost.textContent = money(s.cost);
      const small = document.createElement('small');
      small.textContent = LABEL[s.cycle];
      cost.append(small);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${s.name}`);
      del.addEventListener('click', () => {
        if (del.dataset.armed === '1') {
          subs = subs.filter((x) => x !== s);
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
      const whenEl = document.createElement('span');
      whenEl.className = 'when';
      whenEl.textContent = when(d);
      li.append(name, cost, del, whenEl);
      return li;
    }),
  );
}

function showForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) {
    $('next').value = dayKey(today());
    $('name').focus();
  } else $('open').focus();
}

$('open').addEventListener('click', () => showForm(true));
$('cancel').addEventListener('click', () => showForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = String($('name').value).trim().slice(0, 40);
  const cost = Number($('cost').value);
  const next = String($('next').value);
  if (name === '' || !Number.isFinite(cost) || cost < 0 || !DATE.test(next)) return;
  if (subs.length >= MAX) return;
  subs.push({
    id: Math.max(0, ...subs.map((s) => s.id)) + 1,
    name,
    cost: Math.round(cost * 100) / 100,
    cycle: CYCLE[$('cycle').value] ?? 'month',
    next,
  });
  $('name').value = '';
  $('cost').value = '';
  save();
  render();
  showForm(false);
});

// Move renewals on just after midnight.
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
  currency = String(props.currency ?? 'USD');
  render();
});
render();
atMidnight();
