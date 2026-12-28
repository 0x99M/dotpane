// Estimates the most a home could cost: the monthly budget is the lower of the housing limit and
// the all-debts limit less your debts, and the price is the highest whose payment (loan payment
// plus property tax and insurance) fits it. A rough guide; nothing is sent or saved.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let rules = { front: 28, back: 36, taxes: 1.5 };

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

function factor(rate, months) {
  const r = rate / 100 / 12;
  return r === 0 ? 1 / months : r / (1 - (1 + r) ** -months);
}

function update() {
  const income = num($('income').value);
  const debts = num($('debts').value) || 0;
  const down = num($('down').value) || 0;
  const rate = Number($('rate').value);
  const months = Number($('years').value) * 12;
  const housing = (income / 12) * (rules.front / 100);
  const allDebts = (income / 12) * (rules.back / 100) - debts;
  const budget = Math.min(housing, allDebts);
  const bad = !(income > 0)
    ? 'Type your income before tax'
    : !(rate >= 0 && rate <= 30)
      ? 'The rate goes from 0 to 30%'
      : budget <= 0
        ? `Your debts already use the ${rules.back}% limit`
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['price', 'loan', 'monthly', 'limit']) $(id).textContent = '—';
    return;
  }
  const f = factor(rate, months);
  const pay = (price) => Math.max(0, price - down) * f + (price * rules.taxes) / 100 / 12;
  // The payment rises with the price, so halve the gap until the highest price that fits is found.
  let lo = 0;
  let hi = 1e9;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (pay(mid) <= budget) lo = mid;
    else hi = mid;
  }
  $('price').textContent = money.format(lo);
  $('loan').textContent = money.format(Math.max(0, lo - down));
  $('monthly').textContent = money.format(pay(lo));
  $('limit').textContent =
    housing <= allDebts ? `${rules.front}% for housing` : `${rules.back}% for all debts`;
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: String(props.currency),
      maximumFractionDigits: 0,
    });
  } catch {
    money = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
  }
  const pick = (v, d, lo, hi) =>
    Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : d;
  rules = {
    front: pick(props.front, 28, 10, 60),
    back: pick(props.back, 36, 10, 60),
    taxes: pick(props.taxes, 1.5, 0, 5),
  };
  update();
}

$('income').value = '95000';
$('debts').value = '450';
$('down').value = '40000';
$('rate').value = '6.5';
$('years').value = '30';
for (const id of ['income', 'debts', 'down', 'rate']) $(id).addEventListener('input', update);
$('years').addEventListener('change', update);
dash.onProps(applyProps);
applyProps(dash.props);
