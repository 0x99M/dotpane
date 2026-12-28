// A monthly budget kept in dash.storage: add expenses with a category, see what is left to
// spend this month and per remaining day. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = document.querySelector('.pane');
const KEY = 'expenses';
const DAY = /^\d{4}-\d{2}-\d{2}/u;

/** @type {{ id: string, d: string, a: number, c: string, n: string }[]} */
let expenses = [];
let settings = { budget: 2000, currency: 'USD', categories: [] };

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d) => dayKey(d).slice(0, 7);

function money(value) {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: settings.currency,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: 2 })} ${settings.currency}`;
  }
}

function clean(list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && DAY.test(String(e.d)) && Number.isFinite(Number(e.a)) && Number(e.a) > 0)
    .map((e) => ({
      id: String(e.id ?? Math.random().toString(36).slice(2)),
      d: String(e.d).slice(0, 10),
      a: Math.round(Number(e.a) * 100) / 100,
      c: String(e.c ?? 'Other').slice(0, 40),
      n: String(e.n ?? '').slice(0, 60),
    }));
}

function render() {
  const now = new Date();
  const month = monthKey(now);
  // Newest first; within a day, the last added first.
  const mine = expenses
    .filter((e) => e.d.startsWith(month))
    .reverse()
    .sort((a, b) => b.d.localeCompare(a.d));
  const spent = mine.reduce((sum, e) => sum + e.a, 0);
  const left = settings.budget - spent;
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate() + 1;

  $('month').textContent = now.toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });
  $('spent').textContent = `${money(spent)} of ${money(settings.budget)}`;
  pane.classList.toggle('over', left < 0);
  $('left').textContent = money(Math.abs(left));
  $('left-label').textContent = left < 0 ? 'over budget' : 'left to spend';
  const share = settings.budget > 0 ? Math.min(100, (spent / settings.budget) * 100) : 100;
  $('fill').style.width = `${share}%`;
  $('meter').setAttribute('aria-valuenow', String(Math.round(share)));
  $('per-day').textContent =
    left > 0
      ? `${money(left / daysLeft)} a day for the ${daysLeft === 1 ? 'last day' : `${daysLeft} days left`}`
      : left < 0
        ? 'Spending is over the budget for this month.'
        : 'The budget is used up.';

  $('empty').hidden = mine.length > 0;
  $('list').replaceChildren(
    ...mine.map((e) => {
      const li = document.createElement('li');
      const day = document.createElement('span');
      day.className = 'day';
      day.textContent = new Date(`${e.d}T12:00:00`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
      });
      const what = document.createElement('span');
      what.className = 'what';
      what.dataset.dashPrivate = '';
      what.textContent = e.c;
      if (e.n) {
        const note = document.createElement('small');
        note.textContent = e.n;
        what.append(note);
      }
      const amount = document.createElement('span');
      amount.className = 'amount';
      amount.dataset.dashPrivate = '';
      amount.textContent = money(e.a);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${e.c} ${money(e.a)}`);
      remove.addEventListener('click', () => {
        expenses = expenses.filter((x) => x.id !== e.id);
        save();
      });
      li.append(day, what, amount, remove);
      return li;
    }),
  );
}

function save() {
  // Keep this month and the one before; older months are dropped.
  const now = new Date();
  const keep = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  expenses = expenses.filter((e) => e.d.slice(0, 7) >= keep);
  render();
  dash.storage.set(KEY, expenses).catch((err) => {
    $('per-day').textContent = `Could not save (${err.code ?? 'storage error'}).`;
  });
}

function applyProps(props) {
  const budget = Number(props.budget);
  const currency = String(props.currency ?? '')
    .trim()
    .toUpperCase();
  const categories = (Array.isArray(props.categories) ? props.categories : [])
    .map((c) => String(c).trim().slice(0, 40))
    .filter(Boolean);
  settings = {
    budget: Number.isFinite(budget) && budget >= 0 ? budget : 2000,
    currency: /^[A-Z]{3}$/u.test(currency) ? currency : 'USD',
    categories: categories.length ? [...new Set(categories)] : ['Other'],
  };
  const select = $('category');
  const chosen = select.value;
  select.replaceChildren(
    ...settings.categories.map((c) => {
      const o = document.createElement('option');
      o.value = c;
      o.textContent = c;
      return o;
    }),
  );
  if (settings.categories.includes(chosen)) select.value = chosen;
  render();
}

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const a = Math.round(Number($('amount').value) * 100) / 100;
  if (!Number.isFinite(a) || a <= 0) return;
  expenses.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    d: dayKey(new Date()),
    a,
    c: $('category').value || 'Other',
    n: $('note').value.trim().slice(0, 60),
  });
  $('amount').value = '';
  $('note').value = '';
  save();
});

applyProps(dash.props);
dash.onProps(applyProps);
dash.storage
  .get(KEY)
  .then((stored) => {
    expenses = clean(stored);
    render();
  })
  .catch(() => render());
// Roll over to the new month (and the new day's allowance) without a reload.
setInterval(render, 60_000);
