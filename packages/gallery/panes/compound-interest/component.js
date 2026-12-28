// Grows a lump sum with compound interest: A = P × (1 + r/n)^(n × t), with n the times a year
// interest is added. Shows the interest earned, the effective yearly rate and the doubling time.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const OFTEN = { Yearly: '1', Quarterly: '4', Monthly: '12', Daily: '365' };
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));
const pct = (n) => `${n.toLocaleString('en', { maximumFractionDigits: 2 })}%`;

function update() {
  const amount = num($('amount').value);
  const rate = Number($('rate').value);
  const years = Number($('years').value);
  const n = Number($('often').value);
  const bad = !(amount > 0)
    ? 'Type the amount to start with'
    : !(rate >= 0 && rate <= 100)
      ? 'The rate is a percentage from 0 to 100'
      : !(years >= 1 && years <= 100)
        ? 'Years go from 1 to 100'
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['final', 'interest', 'apy', 'double']) $(id).textContent = '—';
    return;
  }
  const r = rate / 100;
  const final = amount * (1 + r / n) ** (n * years);
  const apy = (1 + r / n) ** n - 1;
  $('after').textContent = `Grows to, after ${years} ${years === 1 ? 'year' : 'years'}`;
  $('final').textContent = money.format(final);
  $('interest').textContent =
    `${money.format(final - amount)} · ${Math.round(((final - amount) / amount) * 100)}%`;
  $('apy').textContent = pct(apy * 100);
  const yrs = apy > 0 ? Math.log(2) / Math.log(1 + apy) : Infinity;
  $('double').textContent = Number.isFinite(yrs)
    ? `${yrs.toLocaleString('en', { maximumFractionDigits: 1 })} years`
    : 'Never at 0%';
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  const pick = (v, d) => (Number.isFinite(Number(v)) ? String(v) : d);
  $('amount').value = pick(props.amount, '10000');
  $('rate').value = pick(props.rate, '5');
  $('years').value = pick(props.years, '10');
  $('often').value = OFTEN[String(props.compounding)] ?? '12';
  update();
}

for (const id of ['amount', 'rate', 'years', 'often']) $(id).addEventListener('input', update);
$('often').addEventListener('change', update);
dash.onProps(applyProps);
applyProps(dash.props);
