// Works out a fixed monthly loan payment: P × r / (1 − (1 + r)^−n), with r the monthly rate and
// n the number of months (or P / n with no interest), and how much of the total is interest.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

function payment(principal, yearlyRate, months) {
  const r = yearlyRate / 100 / 12;
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months);
}

function update() {
  const amount = num($('amount').value);
  const rate = Number($('rate').value);
  const years = Number($('years').value);
  const bad = !(amount > 0)
    ? 'Type the amount to borrow'
    : !(rate >= 0 && rate <= 100)
      ? 'The rate is a percentage from 0 to 100'
      : !(years >= 1 && years <= 50)
        ? 'Years go from 1 to 50'
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['monthly', 'principal', 'interest', 'total']) $(id).textContent = '—';
    $('bar').style.width = '0%';
    return;
  }
  const months = Math.round(years * 12);
  const monthly = payment(amount, rate, months);
  const total = monthly * months;
  $('monthly').textContent = money.format(monthly);
  $('principal').textContent = money.format(amount);
  $('interest').textContent = money.format(total - amount);
  $('total').textContent = money.format(total);
  $('bar').style.width = `${((total - amount) / total) * 100}%`;
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  const pick = (v, d) => (Number.isFinite(Number(v)) ? String(v) : d);
  $('amount').value = pick(props.amount, '25000');
  $('rate').value = pick(props.rate, '6.5');
  $('years').value = pick(props.years, '5');
  update();
}

for (const id of ['amount', 'rate', 'years']) $(id).addEventListener('input', update);
dash.onProps(applyProps);
applyProps(dash.props);
