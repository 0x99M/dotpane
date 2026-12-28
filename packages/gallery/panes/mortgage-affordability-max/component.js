// Home budget: the most a home could cost once property tax, insurance, HOA, mortgage insurance
// (under 20% down) and closing costs are counted, a check of any price against the 28% and 36%
// limits, the affordable price across rates, and equity over time. Kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const FIELDS = [
  'income',
  'debts',
  'cash',
  'rate',
  'years',
  'tax',
  'ins',
  'hoa',
  'pmi',
  'closing',
  'price',
  'grow',
];
const DEFAULTS = {
  income: '110000',
  debts: '500',
  cash: '60000',
  rate: '6.5',
  years: '30',
  tax: '1.1',
  ins: '1500',
  hoa: '0',
  pmi: '0.6',
  closing: '3',
  price: '',
  grow: '3',
};
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let rules = { front: 28, back: 36 };
let tab = 'check';

const stored = /** @type {any} */ (await dash.storage.get('inputs').catch(() => undefined));
for (const f of FIELDS) {
  const v = stored?.[f];
  $(f).value = typeof v === 'string' && v.length < 16 ? v : DEFAULTS[f];
}
if (['rates', 'equity'].includes(stored?.tab)) tab = stored.tab;

const num = (id) => Number(String($(id).value).replace(/[^\d.]/g, '')) || 0;

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function read() {
  return {
    income: num('income'),
    debts: num('debts'),
    cash: num('cash'),
    rate: Number($('rate').value),
    months: Number($('years').value) * 12 || 360,
    tax: num('tax'),
    ins: num('ins'),
    hoa: num('hoa'),
    pmi: num('pmi'),
    closing: num('closing'),
  };
}

const factor = (rate, months) => {
  const r = rate / 100 / 12;
  return r === 0 ? 1 / months : r / (1 - (1 + r) ** -months);
};

// The monthly cost of a price: closing costs come out of the cash first, the rest is the down payment.
function costs(price, i, rate = i.rate) {
  const down = Math.min(price, Math.max(0, i.cash - (price * i.closing) / 100));
  const loan = price - down;
  const parts = {
    loan: loan * factor(rate, i.months),
    tax: (price * i.tax) / 100 / 12,
    ins: i.ins / 12,
    hoa: i.hoa,
    pmi: loan > 0 && down < price * 0.2 ? (loan * i.pmi) / 100 / 12 : 0,
  };
  const total = parts.loan + parts.tax + parts.ins + parts.hoa + parts.pmi;
  return { down, loan, parts, total, cashShort: (price * i.closing) / 100 > i.cash };
}

function budget(i) {
  const gross = i.income / 12;
  return Math.min((gross * rules.front) / 100, (gross * rules.back) / 100 - i.debts);
}

function maxPrice(i, rate = i.rate) {
  const b = budget(i);
  if (b <= 0) return 0;
  let lo = 0;
  let hi = 1e9;
  for (let k = 0; k < 80; k++) {
    const mid = (lo + hi) / 2;
    const c = costs(mid, i, rate);
    if (c.total <= b && !c.cashShort) lo = mid;
    else hi = mid;
  }
  return lo;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const inputs = Object.fromEntries(FIELDS.map((f) => [f, String($(f).value).slice(0, 15)]));
    dash.storage
      .set('inputs', { ...inputs, tab })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const PARTS = [
  ['loan', 'Loan', 'ink'],
  ['tax', 'Property tax', 'lime'],
  ['ins', 'Insurance', 'pale'],
  ['hoa', 'HOA', 'grey'],
  ['pmi', 'PMI', 'red'],
];

function drawCheck(i, price) {
  const c = costs(price, i);
  const gross = i.income / 12;
  $('stack').replaceChildren(
    ...PARTS.filter(([k]) => c.parts[k] > 0).map(([k, , cls]) => {
      const seg = el('i', undefined, cls);
      seg.style.width = `${(c.parts[k] / c.total) * 100}%`;
      return seg;
    }),
  );
  $('stack').setAttribute(
    'aria-label',
    `${money.format(c.total)} a month: ${PARTS.filter(([k]) => c.parts[k] > 0)
      .map(([k, label]) => `${label} ${money.format(c.parts[k])}`)
      .join(', ')}`,
  );
  $('parts').replaceChildren(
    ...PARTS.filter(([k]) => c.parts[k] > 0).map(([k, label, cls]) => {
      const s = el('span');
      s.append(
        el('i', undefined, `key ${cls}`),
        el('span', `${label} ${money.format(c.parts[k])}`),
      );
      return s;
    }),
  );
  const front = gross > 0 ? (c.total / gross) * 100 : 0;
  const back = gross > 0 ? ((c.total + i.debts) / gross) * 100 : 0;
  for (const [key, val, limit] of [
    ['front', front, rules.front],
    ['back', back, rules.back],
  ]) {
    const scale = Math.max(60, Number(val));
    $(`${key}-bar`).style.width = `${Math.min(100, (Number(val) / scale) * 100)}%`;
    $(`${key}-bar`).className = Number(val) > Number(limit) ? 'over' : '';
    $(`${key}-mark`).style.left = `${(Number(limit) / scale) * 100}%`;
    $(`${key}-val`).textContent = `${Math.round(Number(val))}% of ${limit}%`;
  }
  const downShare = price > 0 ? (c.down / price) * 100 : 0;
  $('verdict').textContent = c.cashShort
    ? 'Your cash does not cover the closing costs at this price.'
    : front > rules.front || back > rules.back
      ? `Over the limit: ${money.format(c.total)} a month is more than the rules allow on this income.`
      : `Fits both limits. You put down ${money.format(c.down)} (${Math.round(downShare)}%)${c.parts.pmi > 0 ? ', under 20%, so PMI applies' : ''}.`;
  $('verdict').className =
    `verdict ${c.cashShort || front > rules.front || back > rules.back ? 'bad' : 'ok'}`;
}

function drawRates(i) {
  const rates = Array.from({ length: 29 }, (_, k) => 3 + k * 0.25);
  const prices = rates.map((r) => maxPrice(i, r));
  const top = Math.max(1, ...prices) * 1.05;
  const low = Math.min(...prices) * 0.85;
  const x = (r) => ((r - 3) / 7) * 400;
  const y = (p) => 146 - ((p - low) / (top - low || 1)) * 140;
  const now = Math.min(10, Math.max(3, i.rate));
  const nowPrice = maxPrice(i, now);
  $('rate-chart').replaceChildren(
    ...[0.25, 0.5, 0.75].map((f) =>
      svg('line', { x1: 0, x2: 400, y1: 146 - f * 140, y2: 146 - f * 140, class: 'grid' }),
    ),
    svg('polyline', {
      points: rates.map((r, k) => `${x(r).toFixed(1)},${y(prices[k]).toFixed(1)}`).join(' '),
    }),
    svg('line', { x1: x(now), x2: x(now), y1: 0, y2: 150, class: 'now' }),
  );
  $('rate-chart').setAttribute(
    'aria-label',
    `Affordable price falls from ${money.format(prices[0])} at 3% to ${money.format(prices.at(-1) ?? 0)} at 10%`,
  );
  const step = maxPrice(i, now + 1);
  $('rate-note').textContent =
    `${money.format(prices[0])} at 3%, ${money.format(prices.at(-1) ?? 0)} at 10%. At ${now}%: about ${money.format(nowPrice)}; each point higher takes about ${money.format(Math.max(0, nowPrice - step))} off what you could afford.`;
}

function drawEquity(i, price) {
  const c = costs(price, i);
  const g = num('grow') / 100;
  const r = i.rate / 100 / 12;
  const pay = c.loan * factor(i.rate, i.months);
  const years = i.months / 12;
  const values = [price];
  const balances = [c.loan];
  let bal = c.loan;
  for (let y = 1; y <= years; y++) {
    for (let m = 0; m < 12; m++) bal = Math.max(0, bal * (1 + r) - pay);
    values.push(price * (1 + g) ** y);
    balances.push(bal);
  }
  const top = Math.max(1, ...values) * 1.05;
  const x = (k) => (k / years) * 400;
  const y = (v) => 146 - (v / top) * 140;
  const area = [
    ...values.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`),
    ...balances.map((b, k) => `${x(k).toFixed(1)},${y(b).toFixed(1)}`).reverse(),
  ].join(' ');
  $('eq-chart').replaceChildren(
    svg('polygon', { points: area, class: 'equity' }),
    svg('polyline', {
      points: values.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
      class: 'value',
    }),
    svg('polyline', {
      points: balances.map((b, k) => `${x(k).toFixed(1)},${y(b).toFixed(1)}`).join(' '),
    }),
  );
  const at = (yr) => values[Math.min(yr, years)] - balances[Math.min(yr, years)];
  $('eq-chart').setAttribute(
    'aria-label',
    `Equity grows from ${money.format(price - c.loan)} to ${money.format(at(years))} over ${years} years`,
  );
  $('eq-mid').textContent = `${years / 2} yrs`;
  $('eq-end').textContent = `${years} yrs`;
  $('eq-note').textContent =
    `Equity after 5 years ${money.format(at(5))}, after 10 ${money.format(at(10))}`;
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['check', 'rates', 'equity']) $(`panel-${t}`).hidden = t !== tab;
  const i = read();
  const bad = !(i.income > 0)
    ? 'Type your income before tax'
    : !(i.rate >= 0 && i.rate <= 30)
      ? 'The rate goes from 0 to 30%'
      : budget(i) <= 0
        ? `Your debts already use the ${rules.back}% limit`
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['max', 'loan', 'monthly', 'downpay']) $(id).textContent = '—';
    return;
  }
  const top = maxPrice(i);
  const c = costs(top, i);
  $('max').textContent = money.format(top);
  $('loan').textContent = money.format(c.loan);
  $('monthly').textContent = money.format(c.total);
  $('downpay').textContent =
    `${money.format(c.down)} · ${top > 0 ? Math.round((c.down / top) * 100) : 0}%`;
  const typed = num('price');
  const price = typed > 0 ? typed : Math.floor(top / 1000) * 1000;
  $('price').placeholder = String(Math.floor(top / 1000) * 1000);
  if (tab === 'check') drawCheck(i, price);
  if (tab === 'rates') drawRates(i);
  if (tab === 'equity') drawEquity(i, price);
}

for (const f of FIELDS)
  $(f).addEventListener(f === 'years' ? 'change' : 'input', () => {
    save();
    update();
  });
$('inputs').addEventListener('submit', (e) => e.preventDefault());
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'check';
    save();
    update();
  });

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
  const pick = (v, d) =>
    Number.isFinite(Number(v)) && Number(v) >= 10 && Number(v) <= 60 ? Number(v) : d;
  rules = { front: pick(props.front, 28), back: pick(props.back, 36) };
  update();
}
dash.onProps(applyProps);
applyProps(dash.props);
