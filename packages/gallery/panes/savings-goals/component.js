// One savings goal with a target and a date, and a log of deposits and withdrawals in dash.storage:
// how much is saved and how much to put away each month to get there in time. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DAY = /^\d{4}-\d{2}-\d{2}/;
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inAYear = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return dayKey(d);
};
const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

const rawGoal = /** @type {any} */ (await dash.storage.get('goal').catch(() => undefined));
let goal = {
  name: String(rawGoal?.name ?? '').slice(0, 40) || 'Emergency fund',
  target: Number(rawGoal?.target) > 0 ? Number(rawGoal.target) : 5000,
  date: DAY.test(String(rawGoal?.date)) ? String(rawGoal.date).slice(0, 10) : inAYear(),
};
const rawLog = await dash.storage.get('deposits').catch(() => undefined);
/** @type {{ id: string, d: string, a: number }[]} */
let log = (Array.isArray(rawLog) ? rawLog : [])
  .filter((x) => x && DAY.test(String(x.d)) && Number.isFinite(Number(x.a)) && Number(x.a) !== 0)
  .slice(-500)
  .map((x) => ({
    id: String(x.id ?? Math.random()).slice(0, 20),
    d: String(x.d).slice(0, 10),
    a: Number(x.a),
  }));

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}

function render() {
  const saved = log.reduce((s, x) => s + x.a, 0);
  const share = Math.max(0, Math.min(100, (saved / goal.target) * 100));
  $('title').textContent = goal.name;
  $('of').textContent = `Saved of ${money.format(goal.target)} · ${Math.round(share)}%`;
  $('saved').textContent = (saved < 0 ? '−' : '') + money.format(Math.abs(saved));
  $('fill').style.width = `${share}%`;
  $('meter').setAttribute('aria-valuenow', String(Math.round(share)));

  const now = new Date();
  const end = new Date(`${goal.date}T12:00:00`);
  const months =
    (end.getFullYear() - now.getFullYear()) * 12 +
    end.getMonth() -
    now.getMonth() +
    (end.getDate() >= now.getDate() ? 0 : -1);
  const left = goal.target - saved;
  const when = end.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  $('pace').textContent =
    left <= 0
      ? 'Goal reached. Well done.'
      : end < now
        ? `${money.format(left)} to go; the date (${when}) has passed.`
        : months < 1
          ? `${money.format(left)} to go by ${when}.`
          : `Save ${money.format(left / months)} a month to reach it by ${when}.`;

  $('list').replaceChildren(
    ...log
      .slice(-6)
      .reverse()
      .map((x) => {
        const li = document.createElement('li');
        const day = document.createElement('span');
        day.className = 'sub';
        day.textContent = new Date(`${x.d}T12:00:00`).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
        });
        const what = document.createElement('span');
        what.className = 'grow';
        what.textContent = x.a > 0 ? 'Added' : 'Taken out';
        const amt = document.createElement('span');
        amt.className = `num ${x.a > 0 ? 'in' : 'out'}`;
        amt.textContent = `${x.a > 0 ? '+' : '−'}${money.format(Math.abs(x.a))}`;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'x';
        remove.textContent = '×';
        remove.setAttribute('aria-label', 'Remove this entry');
        remove.addEventListener('click', () => {
          log = log.filter((y) => y !== x);
          dash.storage.set('deposits', log).catch(fail);
          render();
        });
        li.append(day, what, amt, remove);
        return li;
      }),
  );
}

function record(sign) {
  const a = num($('amount').value);
  if (!(a > 0)) {
    $('amount').focus();
    return;
  }
  log.push({
    id: Date.now().toString(36),
    d: dayKey(new Date()),
    a: (sign * Math.round(a * 100)) / 100,
  });
  log = log.slice(-500);
  $('amount').value = '';
  dash.storage.set('deposits', log).catch(fail);
  render();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  record(1);
});
$('out').addEventListener('click', () => record(-1));
$('edit').addEventListener('click', () => {
  const open = $('goal').hidden;
  $('goal').hidden = !open;
  $('edit').setAttribute('aria-expanded', String(open));
  $('edit').textContent = open ? 'Close' : 'Edit';
  if (open) {
    $('g-name').value = goal.name;
    $('g-target').value = String(goal.target);
    $('g-date').value = goal.date;
  }
});
$('goal').addEventListener('submit', (e) => {
  e.preventDefault();
  const target = num($('g-target').value);
  if (!(target > 0) || !DAY.test($('g-date').value)) return;
  goal = {
    name: String($('g-name').value).trim().slice(0, 40) || 'My goal',
    target,
    date: $('g-date').value,
  };
  dash.storage.set('goal', goal).catch(fail);
  $('goal').hidden = true;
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
