// A trip budget kept in dash.storage: the trip's dates and budget, what you spend as you go, what
// is left and what that leaves for each remaining day. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DAY = /^\d{4}-\d{2}-\d{2}/;
const MS = 86_400_000;
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (days) => dayKey(new Date(Date.now() + days * MS));
const at = (key) => new Date(`${key}T12:00:00`);
const days = (a, b) => Math.round((at(b).getTime() - at(a).getTime()) / MS) + 1;
const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));
const short = (key) => at(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const rawTrip = /** @type {any} */ (await dash.storage.get('trip').catch(() => undefined));
let trip = {
  name: String(rawTrip?.name ?? '').slice(0, 40) || 'My trip',
  budget: Number(rawTrip?.budget) > 0 ? Number(rawTrip.budget) : 1500,
  start: DAY.test(String(rawTrip?.start)) ? String(rawTrip.start).slice(0, 10) : plus(0),
  end: DAY.test(String(rawTrip?.end)) ? String(rawTrip.end).slice(0, 10) : plus(6),
};
if (trip.end < trip.start) trip.end = trip.start;
const rawSpend = await dash.storage.get('spend').catch(() => undefined);
/** @type {{ id: string, d: string, a: number, n: string }[]} */
let spend = (Array.isArray(rawSpend) ? rawSpend : [])
  .filter((x) => x && DAY.test(String(x.d)) && Number(x.a) > 0)
  .slice(-400)
  .map((x) => ({
    id: String(x.id ?? Math.random()).slice(0, 20),
    d: String(x.d).slice(0, 10),
    a: Number(x.a),
    n: String(x.n ?? '').slice(0, 40),
  }));

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}

function render() {
  const today = dayKey(new Date());
  const total = days(trip.start, trip.end);
  const spent = spend.reduce((s, x) => s + x.a, 0);
  const left = trip.budget - spent;
  $('name').textContent = trip.name;
  const where =
    today < trip.start
      ? `starts in ${days(today, trip.start) - 1} ${days(today, trip.start) === 2 ? 'day' : 'days'}`
      : today > trip.end
        ? 'over'
        : `day ${days(trip.start, today)} of ${total}`;
  $('dates').textContent = `${short(trip.start)} – ${short(trip.end)} · ${where}`;
  $('left-label').textContent =
    left < 0 ? 'Over budget by' : `Left of ${money.format(trip.budget)}`;
  $('left').textContent = money.format(Math.abs(left));
  document.querySelector('.pane')?.classList.toggle('over', left < 0);
  const share = Math.min(100, (spent / trip.budget) * 100);
  $('fill').style.width = `${share}%`;
  $('meter').setAttribute('aria-valuenow', String(Math.round(share)));
  const remaining = today < trip.start ? total : today > trip.end ? 0 : days(today, trip.end);
  $('pace').textContent =
    left <= 0
      ? 'Nothing left in the budget.'
      : remaining === 0
        ? `The trip is over, ${money.format(left)} under budget.`
        : `${money.format(left / remaining)} a day for ${remaining === total ? 'the' : 'the last'} ${remaining} ${remaining === 1 ? 'day' : 'days'}`;

  $('list').replaceChildren(
    ...spend
      .slice()
      .reverse()
      .sort((a, b) => b.d.localeCompare(a.d))
      .slice(0, 30)
      .map((x) => {
        const li = document.createElement('li');
        const d = document.createElement('span');
        d.className = 'sub';
        d.textContent = short(x.d);
        const n = document.createElement('span');
        n.dataset.dashPrivate = '';
        n.className = 'grow';
        n.textContent = x.n || 'Spent';
        const a = document.createElement('span');
        a.dataset.dashPrivate = '';
        a.className = 'num';
        a.textContent = money.format(x.a);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'x';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove ${x.n || 'this'}`);
        remove.addEventListener('click', () => {
          spend = spend.filter((y) => y !== x);
          dash.storage.set('spend', spend).catch(fail);
          render();
        });
        li.append(d, n, a, remove);
        return li;
      }),
  );
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = num($('amount').value);
  if (!(a > 0)) return;
  spend.push({
    id: Date.now().toString(36),
    d: dayKey(new Date()),
    a: Math.round(a * 100) / 100,
    n: String($('note').value).trim().slice(0, 40),
  });
  spend = spend.slice(-400);
  $('amount').value = '';
  $('note').value = '';
  dash.storage.set('spend', spend).catch(fail);
  render();
});
$('edit').addEventListener('click', () => {
  const open = $('trip').hidden;
  $('trip').hidden = !open;
  $('edit').textContent = open ? 'Close' : 'Edit';
  $('edit').setAttribute('aria-expanded', String(open));
  if (open) {
    $('t-name').value = trip.name;
    $('t-budget').value = String(trip.budget);
    $('t-start').value = trip.start;
    $('t-end').value = trip.end;
  }
});
$('trip').addEventListener('submit', (e) => {
  e.preventDefault();
  const budget = num($('t-budget').value);
  const start = $('t-start').value;
  const end = $('t-end').value;
  if (!(budget > 0) || !DAY.test(start) || !DAY.test(end)) return;
  trip = {
    name: String($('t-name').value).trim().slice(0, 40) || 'My trip',
    budget,
    start,
    end: end < start ? start : end,
  };
  dash.storage.set('trip', trip).catch(fail);
  $('trip').hidden = true;
  $('edit').textContent = 'Edit';
  $('edit').setAttribute('aria-expanded', 'false');
  render();
});

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
