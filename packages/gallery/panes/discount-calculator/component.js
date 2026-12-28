// Works out a sale price: the price less a % off, less an extra % off on what is left, plus
// sales tax. Shows what you save and the real discount of the two stacked. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));
const pct = (n) => `${n.toLocaleString('en', { maximumFractionDigits: 1 })}%`;

function update() {
  const price = num($('price').value);
  const off = Number($('off').value || 0);
  const extra = Number($('extra').value || 0);
  const tax = Number($('tax').value || 0);
  const bad = !(price > 0)
    ? 'Type the price'
    : !(off >= 0 && off <= 100 && extra >= 0 && extra <= 100)
      ? 'Discounts are percentages from 0 to 100'
      : !(tax >= 0 && tax <= 50)
        ? 'Sales tax goes from 0 to 50%'
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['pay', 'save', 'real', 'tax-amount']) $(id).textContent = '—';
    return;
  }
  const net = price * (1 - off / 100) * (1 - extra / 100);
  const taxAmount = net * (tax / 100);
  const saved = price - net;
  $('pay').textContent = money.format(net + taxAmount);
  $('save').textContent = money.format(saved);
  $('real').textContent =
    off > 0 && extra > 0
      ? `${pct((saved / price) * 100)}, not ${pct(off + extra)}`
      : pct((saved / price) * 100);
  $('tax-amount').textContent = tax > 0 ? money.format(taxAmount) : 'None';
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  const tax = Number(props.tax);
  $('tax').value = Number.isFinite(tax) && tax >= 0 ? String(tax) : '0';
  update();
}

$('price').value = '80';
$('off').value = '25';
$('extra').value = '10';
for (const id of ['price', 'off', 'extra', 'tax']) $(id).addEventListener('input', update);
dash.onProps(applyProps);
applyProps(dash.props);
