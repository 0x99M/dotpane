// Converts pay between hour, day, week, month and year from the hours, days and paid weeks you
// work. Months are a twelfth of the year. Before tax; nothing is sent or saved.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const PERIODS = ['hour', 'day', 'week', 'month', 'year'];
const LABELS = { hour: 'An hour', day: 'A day', week: 'A week', month: 'A month', year: 'A year' };
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let whole = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let work = { hours: 40, days: 5, weeks: 52 };

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

// How many of each period make a year.
function perYear() {
  return {
    hour: work.hours * work.weeks,
    day: work.days * work.weeks,
    week: work.weeks,
    month: 12,
    year: 1,
  };
}

function update() {
  const amount = num($('amount').value);
  const per = PERIODS.includes($('per').value) ? $('per').value : 'year';
  const bad = !(amount > 0) ? 'Type an amount of pay' : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  const n = perYear();
  const yearly = amount * n[per];
  $('out').replaceChildren(
    ...PERIODS.map((p) => {
      const li = document.createElement('li');
      if (p === per) li.className = 'from';
      const label = document.createElement('span');
      label.textContent = LABELS[p];
      const value = document.createElement('b');
      const v = yearly / n[p];
      value.textContent = bad ? '—' : (v >= 1000 ? whole : money).format(v);
      li.append(label, value);
      return li;
    }),
  );
  $('basis').textContent =
    `${work.hours} hours over ${work.days} days a week, ${work.weeks} paid weeks a year. Before tax.`;
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
    whole = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: String(props.currency),
      maximumFractionDigits: 0,
    });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
    whole = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
  }
  const pick = (v, d, lo, hi) =>
    Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : d;
  work = {
    hours: pick(props.hours, 40, 1, 100),
    days: pick(props.days, 5, 1, 7),
    weeks: pick(props.weeks, 52, 1, 53),
  };
  update();
}

$('amount').value = '60000';
$('per').value = 'year';
$('amount').addEventListener('input', update);
$('per').addEventListener('change', update);
dash.onProps(applyProps);
applyProps(dash.props);
