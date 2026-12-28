// Debts kept in dash.storage and a month-by-month payoff plan: minimums on every debt, the rest
// of the budget on the first debt in line (highest rate or smallest balance), rolling over.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 20;
const MAX_MONTHS = 600;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((d) => isObj(d) && typeof d.name === 'string' && d.name.trim() !== '')
    .map((d, i) => ({
      id: Number.isFinite(d.id) ? d.id : i + 1,
      name: d.name.trim().slice(0, 30),
      balance: num(d.balance, 0, 1e9) ?? 0,
      rate: num(d.rate, 0, 100) ?? 0,
      min: num(d.min, 0, 1e8) ?? 0,
    }))
    .slice(0, MAX);
}

let props = dash.props;
let debts = [];
try {
  debts = clean(await dash.storage.get('debts'));
} catch (err) {
  dash.log('could not read debts:', err.code ?? err);
}
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('debts', debts).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function money(n) {
  const currency = String(props.currency ?? 'USD');
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${Math.round(n)} ${currency}`;
  }
}
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' });
const monthAfter = (n) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
};

// Month by month: interest, then minimums, then the rest to debts in order.
function simulate(list, budget, snowball) {
  const bal = list.map((d) => d.balance);
  const paidOff = list.map((d) => (d.balance <= 0 ? 0 : null));
  let interest = 0;
  let month = 0;
  while (bal.some((b) => b > 0.005) && month < MAX_MONTHS) {
    month += 1;
    list.forEach((d, i) => {
      if (bal[i] <= 0) return;
      const add = (bal[i] * d.rate) / 1200;
      bal[i] += add;
      interest += add;
    });
    let pool = budget;
    list.forEach((d, i) => {
      const pay = Math.min(d.min, bal[i], pool);
      bal[i] -= pay;
      pool -= pay;
    });
    const order = list
      .map((d, i) => i)
      .filter((i) => bal[i] > 0.005)
      .sort((a, b) =>
        snowball
          ? bal[a] - bal[b] || list[b].rate - list[a].rate
          : list[b].rate - list[a].rate || bal[a] - bal[b],
      );
    for (const i of order) {
      const pay = Math.min(pool, bal[i]);
      bal[i] -= pay;
      pool -= pay;
    }
    bal.forEach((b, i) => {
      if (b <= 0.005 && paidOff[i] === null) {
        paidOff[i] = month;
        bal[i] = 0;
      }
    });
  }
  return { months: month, interest, paidOff, stuck: bal.some((b) => b > 0.005) };
}

function render() {
  const snowball = String(props.method).startsWith('Smallest');
  const mins = debts.reduce((s, d) => s + d.min, 0);
  const budgetProp = Number(props.budget);
  const budget = Math.max(Number.isFinite(budgetProp) ? budgetProp : 0, mins);
  const plan = simulate(debts, budget, snowball);
  const owed = debts.reduce((s, d) => s + d.balance, 0);
  $('empty').hidden = debts.length > 0;
  const warn = [];
  if (debts.length > 0 && budgetProp < mins)
    warn.push(`The budget is below the minimums; planned with ${money(mins)} a month.`);
  if (plan.stuck) warn.push('At this budget the debts are never paid off: interest grows faster.');
  $('warn').hidden = warn.length === 0;
  $('warn').textContent = warn.join(' ');
  if (debts.length === 0 || owed <= 0) {
    $('free').textContent = debts.length === 0 ? '–' : 'Now';
    $('sum').textContent =
      debts.length === 0 ? 'Add your debts to see a plan' : 'Nothing left to pay';
  } else if (plan.stuck) {
    $('free').textContent = 'Not at this budget';
    $('sum').textContent = `${money(owed)} owed`;
  } else {
    $('free').textContent = fmtMonth.format(monthAfter(plan.months));
    const years = plan.months >= 24 ? ` (${(plan.months / 12).toFixed(1)} years)` : '';
    $('sum').textContent =
      `${plan.months} months${years} · ${money(plan.interest)} interest · ${money(budget)} a month`;
  }
  const order = debts
    .map((d, i) => ({ d, at: plan.paidOff[i] }))
    .sort((a, b) => (a.at ?? 1e9) - (b.at ?? 1e9));
  $('list').replaceChildren(
    ...order.map(({ d, at }) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `Edit ${d.name}`);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = d.name;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${money(d.balance)} · ${d.rate}% · ${money(d.min)}/mo`;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent =
        at === null ? 'Never' : at === 0 ? 'Paid' : fmtMonth.format(monthAfter(at));
      const small = document.createElement('small');
      small.textContent = at === null ? 'at this budget' : at === 0 ? '' : `in ${at} mo`;
      when.append(small);
      b.append(name, when, meta);
      b.addEventListener('click', () => openForm(d));
      li.append(b);
      return li;
    }),
  );
}

function openForm(d) {
  editing = d?.id ?? 0;
  $('form').hidden = false;
  $('open').hidden = true;
  $('submit').textContent = d ? 'Save' : 'Add';
  $('del').hidden = !d;
  $('name').value = d?.name ?? '';
  $('balance').value = d ? String(d.balance) : '';
  $('rate').value = d ? String(d.rate) : '';
  $('min').value = d ? String(d.min) : '';
  $('name').focus();
}
function closeForm() {
  editing = 0;
  $('form').hidden = true;
  $('open').hidden = false;
  $('open').focus();
}

$('open').addEventListener('click', () => openForm(undefined));
$('cancel').addEventListener('click', closeForm);
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = {
    name: String($('name').value).trim().slice(0, 30),
    balance: num(Number($('balance').value), 0, 1e9),
    rate: num(Number($('rate').value), 0, 100),
    min: num(Number($('min').value), 0, 1e8),
  };
  if (data.name === '' || data.balance === null || data.rate === null || data.min === null) return;
  const d = debts.find((x) => x.id === editing);
  if (d) Object.assign(d, data);
  else if (debts.length < MAX)
    debts.push({ id: Math.max(0, ...debts.map((x) => x.id)) + 1, ...data });
  save();
  render();
  closeForm();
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
  debts = debts.filter((x) => x.id !== editing);
  save();
  render();
  closeForm();
});

dash.onProps((p) => {
  props = p;
  render();
});
render();
