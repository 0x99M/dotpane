// Splits a bill: the tip on top, then the total shared between the people. Sums are worked out
// in whole cents (or the currency's smallest unit) so the shares always add up to the total.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const TIPS = [0, 10, 15, 18, 20];
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let digits = 2;
let tip = 15;
let people = 2;

function parse(text) {
  const n = Number(String(text).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const fmt = (minor) => money.format(minor / 10 ** digits);

function drawTips() {
  const custom = !TIPS.includes(tip);
  $('tips').replaceChildren(
    ...TIPS.map((t) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${t}%`;
      button.setAttribute('aria-pressed', String(t === tip));
      button.addEventListener('click', () => {
        tip = t;
        drawTips();
        update();
      });
      return button;
    }),
    (() => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '100';
      input.placeholder = 'Other';
      input.className = custom ? 'on' : '';
      input.value = custom ? String(tip) : '';
      input.setAttribute('aria-label', 'Other tip %');
      input.addEventListener('input', () => {
        const v = Number(input.value);
        tip = Number.isFinite(v) && v >= 0 ? Math.min(v, 100) : 0;
        for (const b of $('tips').querySelectorAll('button'))
          b.setAttribute('aria-pressed', 'false');
        input.className = 'on';
        update();
      });
      return input;
    })(),
  );
}

function update() {
  const bill = Math.round(parse($('bill').value) * 10 ** digits);
  const tipMinor = Math.round((bill * tip) / 100);
  const total = bill + tipMinor;
  const each = Math.floor(total / people);
  const extra = total - each * people; // a few cents some people pay so the shares add up
  $('people').textContent = String(people);
  $('less').disabled = people <= 1;
  $('tip-amount').textContent = fmt(tipMinor);
  $('total').textContent = fmt(total);
  $('each').textContent = extra > 0 ? `${fmt(each)}–${fmt(each + 1)}` : fmt(each);
  $('each').title = extra > 0 ? `${extra} of you pay one more ${digits ? 'cent' : 'unit'}` : '';
}

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  digits = money.resolvedOptions().maximumFractionDigits;
  const t = Number(props.tip);
  tip = Number.isFinite(t) ? Math.min(Math.max(t, 0), 50) : 15;
  drawTips();
  update();
}

$('bill').addEventListener('input', update);
$('less').addEventListener('click', () => {
  people = Math.max(1, people - 1);
  update();
});
$('more').addEventListener('click', () => {
  people = Math.min(50, people + 1);
  update();
});
dash.onProps(applyProps);
applyProps(dash.props);
