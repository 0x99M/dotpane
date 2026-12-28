// Financial independence: the target is yearly spending ÷ the withdrawal rate, and the years to it
// come from growing what is invested by the real return and adding the yearly saving. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let opts = { age: 30, ret: 5, wr: 4 };

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

// Whole years until the balance reaches the target (0 if it already has), or null past 100.
function yearsTo(target, have, save, ret) {
  let bal = have;
  for (let y = 0; y <= 100; y++) {
    if (bal >= target) return y;
    bal = bal * (1 + ret / 100) + save;
  }
  return null;
}

function update() {
  const spend = num($('spend').value);
  const have = num($('have').value) || 0;
  const save = num($('save').value) || 0;
  const bad = !(spend > 0) ? 'Type what you spend in a year' : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['years', 'target', 'share', 'age']) $(id).textContent = '—';
    $('fill').style.width = '0%';
    $('note').textContent = '';
    return;
  }
  const target = spend / (opts.wr / 100);
  const years = yearsTo(target, have, save, opts.ret);
  const share = Math.min(100, (have / target) * 100);
  $('target').textContent = money.format(target);
  $('share').textContent = `${money.format(have)} · ${Math.round(share)}%`;
  $('fill').style.width = `${share}%`;
  $('meter').setAttribute('aria-valuenow', String(Math.round(share)));
  if (years === 0) {
    $('hero-label').textContent = 'Financially independent';
    $('years').textContent = 'Already there';
    $('age').textContent = String(opts.age);
  } else if (years === null) {
    $('hero-label').textContent = 'Financially independent in';
    $('years').textContent = 'Over 100 years';
    $('age').textContent = '—';
  } else {
    $('hero-label').textContent = 'Financially independent in';
    $('years').textContent = `${years} ${years === 1 ? 'year' : 'years'}`;
    $('age').textContent = String(opts.age + years);
  }
  $('note').textContent = `${opts.wr}% withdrawal, ${opts.ret}% return after inflation`;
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
  opts = {
    age: Math.round(pick(props.age, 30, 0, 100)),
    ret: pick(props.returnRate, 5, 0, 20),
    wr: pick(props.withdrawal, 4, 1, 10),
  };
  update();
}

$('spend').value = '40000';
$('have').value = '50000';
$('save').value = '20000';
for (const id of ['spend', 'have', 'save']) $(id).addEventListener('input', update);
dash.onProps(applyProps);
applyProps(dash.props);
