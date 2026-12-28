// Plans a fixed-rate loan month by month: the payment, an amortisation schedule, a balance chart,
// what an extra monthly payment saves, and a comparison with a second loan. Inputs stay in storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const FIELDS = ['amount', 'rate', 'years', 'extra', 'b-amount', 'b-rate', 'b-years'];
const DEFAULTS = {
  amount: '300000',
  rate: '6.5',
  years: '30',
  extra: '200',
  'b-amount': '300000',
  'b-rate': '5.9',
  'b-years': '15',
};
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let whole = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let tab = 'chart';
const stored = /** @type {any} */ (await dash.storage.get('inputs').catch(() => undefined));
for (const f of FIELDS) {
  const v = stored?.[f];
  $(f).value = typeof v === 'string' && v.length < 20 ? v : DEFAULTS[f];
}
if (typeof stored?.tab === 'string' && ['chart', 'table', 'compare'].includes(stored.tab))
  tab = stored.tab;

const num = (id) => Number(String($(id).value).replace(/[^\d.]/g, ''));

function payment(p, yearly, months) {
  const r = yearly / 100 / 12;
  return r === 0 ? p / months : (p * r) / (1 - (1 + r) ** -months);
}

// Month by month until the balance is gone: [{ interest, principal, balance }].
function schedule(p, yearly, months, extra) {
  const r = yearly / 100 / 12;
  const pay = payment(p, yearly, months);
  const rows = [];
  let balance = p;
  while (balance > 0.005 && rows.length < 600) {
    const interest = balance * r;
    const principal = Math.min(pay - interest + extra, balance);
    balance -= principal;
    rows.push({ interest, principal, balance: Math.max(balance, 0) });
  }
  return { pay, rows, interest: rows.reduce((a, x) => a + x.interest, 0) };
}

function validate(prefix) {
  const amount = num(`${prefix}amount`);
  const rate = Number($(`${prefix}rate`).value);
  const years = Number($(`${prefix}years`).value);
  if (!(amount > 0)) return 'Type the amount to borrow';
  if (!(rate >= 0 && rate <= 100)) return 'The rate is a percentage from 0 to 100';
  if (!(years >= 1 && years <= 50)) return 'Years go from 1 to 50';
  return '';
}

function payoffDate(months) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

const span = (months) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} yr` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || '0 mo';
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function drawChart(base, fast, hasExtra) {
  const n = base.rows.length;
  const p = num('amount');
  const ns = 'http://www.w3.org/2000/svg';
  const line = (rows, cls) => {
    const pts = [[0, 150 - 4]];
    rows.forEach((r, i) => pts.push([((i + 1) / n) * 400, 150 - 4 - (r.balance / p) * 140]));
    const poly = document.createElementNS(ns, 'polyline');
    poly.setAttribute('points', pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
    poly.setAttribute('class', cls);
    return poly;
  };
  const grid = [0.25, 0.5, 0.75].map((f) => {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', '0');
    l.setAttribute('x2', '400');
    l.setAttribute('y1', String(146 - f * 140));
    l.setAttribute('y2', String(146 - f * 140));
    l.setAttribute('class', 'grid');
    return l;
  });
  $('chart').replaceChildren(
    ...grid,
    line(base.rows, 'base'),
    ...(hasExtra ? [line(fast.rows, 'fast')] : []),
  );
  $('axis-mid').textContent = span(Math.round(n / 2));
  $('axis-end').textContent = span(n);
  $('chart').setAttribute(
    'aria-label',
    `Balance falling from ${whole.format(p)} to nothing over ${span(n)}${hasExtra ? `, or over ${span(fast.rows.length)} with extra payments` : ''}`,
  );
}

function drawTable(rows) {
  const monthly = $('monthly-rows').checked;
  $('period-head').textContent = monthly ? 'Month' : 'Year';
  const groups = [];
  rows.forEach((r, i) => {
    const g = monthly ? i : Math.floor(i / 12);
    groups[g] ??= { interest: 0, principal: 0, balance: 0 };
    groups[g].interest += r.interest;
    groups[g].principal += r.principal;
    groups[g].balance = r.balance;
  });
  $('rows').replaceChildren(
    ...groups.map((g, i) => {
      const tr = el('tr');
      tr.append(
        el('td', String(i + 1)),
        el('td', money.format(g.interest)),
        el('td', money.format(g.principal)),
        el('td', money.format(g.balance)),
      );
      return tr;
    }),
  );
}

function drawCompare(a) {
  const bad = validate('b-');
  if (bad) {
    $('compare').replaceChildren();
    $('verdict').textContent = `Loan B: ${bad}`;
    return;
  }
  const b = schedule(
    num('b-amount'),
    Number($('b-rate').value),
    Math.round(Number($('b-years').value) * 12),
    0,
  );
  const rows = [
    ['Monthly payment', a.pay, b.pay],
    ['Total interest', a.interest, b.interest],
    ['Total paid', num('amount') + a.interest, num('b-amount') + b.interest],
  ];
  $('compare').replaceChildren(
    ...rows.map(([label, x, y]) => {
      const tr = el('tr');
      const d = y - x;
      tr.append(
        el('th', label),
        el('td', money.format(x)),
        el('td', money.format(y)),
        el(
          'td',
          `${d > 0 ? '+' : d < 0 ? '−' : ''}${money.format(Math.abs(d))}`,
          d < 0 ? 'less' : d > 0 ? 'more' : '',
        ),
      );
      return tr;
    }),
    (() => {
      const tr = el('tr');
      tr.append(
        el('th', 'Paid off'),
        el('td', payoffDate(a.rows.length)),
        el('td', payoffDate(b.rows.length)),
        el('td', ''),
      );
      return tr;
    })(),
  );
  const d = b.interest - a.interest;
  $('verdict').textContent =
    Math.abs(d) < 1
      ? 'Both loans cost the same in interest.'
      : `Loan B costs ${whole.format(Math.abs(d))} ${d > 0 ? 'more' : 'less'} in interest than loan A (without extra payments).`;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const inputs = Object.fromEntries(FIELDS.map((f) => [f, String($(f).value).slice(0, 19)]));
    dash.storage
      .set('inputs', { ...inputs, tab })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['chart', 'table', 'compare']) $(`panel-${t}`).hidden = t !== tab;
  const bad = validate('');
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['monthly', 'interest', 'payoff', 'saving']) $(id).textContent = '—';
    return;
  }
  const p = num('amount');
  const rate = Number($('rate').value);
  const months = Math.round(Number($('years').value) * 12);
  const extra = Math.min(num('extra') || 0, p);
  const base = schedule(p, rate, months, 0);
  const fast = schedule(p, rate, months, extra);
  $('monthly').textContent = money.format(base.pay);
  $('interest').textContent = whole.format(fast.interest);
  $('payoff').textContent = `${payoffDate(fast.rows.length)} · ${span(fast.rows.length)}`;
  $('saving').textContent =
    extra > 0
      ? `${whole.format(base.interest - fast.interest)} · ${span(base.rows.length - fast.rows.length)} sooner`
      : 'Add an extra payment';
  if (tab === 'chart') drawChart(base, fast, extra > 0);
  if (tab === 'table') drawTable(fast.rows);
  if (tab === 'compare') drawCompare(base);
}

for (const f of FIELDS)
  $(f).addEventListener('input', () => {
    save();
    update();
  });
for (const form of [$('inputs'), $('b-inputs')])
  form.addEventListener('submit', (e) => e.preventDefault());
$('monthly-rows').addEventListener('change', update);
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    save();
    update();
  });

function applyProps(props) {
  /** @type {Intl.NumberFormatOptions} */
  const opts = { style: 'currency', currency: String(props.currency) };
  try {
    money = new Intl.NumberFormat('en', opts);
    whole = new Intl.NumberFormat('en', { ...opts, maximumFractionDigits: 0 });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
    whole = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
  }
  update();
}
dash.onProps(applyProps);
applyProps(dash.props);
