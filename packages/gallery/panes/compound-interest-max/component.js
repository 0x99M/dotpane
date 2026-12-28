// Grows savings month by month: a starting amount plus a monthly addition that can rise each year,
// with compound interest. Charts and lists each year, shows today's money after inflation and
// compares three rates. Inputs are kept in dash.storage. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const FIELDS = [
  'start',
  'monthly',
  'rate',
  'years',
  'raise',
  'inflation',
  'often',
  'rate-a',
  'rate-b',
  'rate-c',
];
const DEFAULTS = {
  start: '5000',
  monthly: '300',
  rate: '6',
  years: '25',
  raise: '2',
  inflation: '2.5',
  often: '12',
  'rate-a': '4',
  'rate-b': '6',
  'rate-c': '8',
};
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let tab = 'growth';

const stored = /** @type {any} */ (await dash.storage.get('inputs').catch(() => undefined));
for (const f of FIELDS) {
  const v = stored?.[f];
  $(f).value = typeof v === 'string' && v.length < 16 ? v : DEFAULTS[f];
}
if (['growth', 'table', 'compare'].includes(stored?.tab)) tab = stored.tab;

const num = (id) => Number(String($(id).value).replace(/[^\d.]/g, ''));

// Year by year: [{ put, interest, balance }] with put and interest summed from the start.
function grow(rate, inp) {
  const g = (1 + rate / 100 / inp.n) ** (inp.n / 12) - 1;
  let balance = inp.start;
  let put = inp.start;
  let add = inp.monthly;
  const rows = [];
  for (let y = 0; y < inp.years; y++) {
    for (let m = 0; m < 12; m++) {
      balance = balance * (1 + g) + add;
      put += add;
    }
    rows.push({ put, interest: balance - put, balance });
    add *= 1 + inp.raise / 100;
  }
  return rows;
}

function read() {
  return {
    start: num('start'),
    monthly: num('monthly'),
    rate: Number($('rate').value),
    years: Math.round(Number($('years').value)),
    raise: Number($('raise').value || 0),
    inflation: Number($('inflation').value || 0),
    n: Number($('often').value) || 12,
  };
}

function check(i) {
  if (!(i.start > 0 || i.monthly > 0)) return 'Type a starting amount or a monthly addition';
  if (!(i.rate >= 0 && i.rate <= 100)) return 'The rate is a percentage from 0 to 100';
  if (!(i.years >= 1 && i.years <= 60)) return 'Years go from 1 to 60';
  if (!(i.raise >= 0 && i.raise <= 50 && i.inflation >= 0 && i.inflation <= 50))
    return 'Raise and inflation go from 0 to 50%';
  return '';
}

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function grid() {
  return [0.25, 0.5, 0.75].map((f) =>
    svg('line', { x1: 0, x2: 400, y1: 148 - f * 140, y2: 148 - f * 140, class: 'grid' }),
  );
}

function drawBars(rows) {
  const top = rows.at(-1)?.balance || 1;
  const w = 400 / rows.length;
  const gap = Math.min(2, w * 0.2);
  const bars = rows.flatMap((r, i) => {
    const hPut = (r.put / top) * 140;
    const hInt = (Math.max(r.interest, 0) / top) * 140;
    return [
      svg('rect', {
        x: i * w + gap / 2,
        y: 148 - hPut,
        width: w - gap,
        height: hPut,
        class: 'put',
      }),
      svg('rect', {
        x: i * w + gap / 2,
        y: 148 - hPut - hInt,
        width: w - gap,
        height: hInt,
        class: 'int',
      }),
    ];
  });
  $('bars').replaceChildren(...grid(), ...bars);
  $('bars').setAttribute(
    'aria-label',
    `Balance by year, growing to ${money.format(top)} after ${rows.length} years`,
  );
  $('mid').textContent = rows.length > 2 ? `Year ${Math.ceil(rows.length / 2)}` : '';
  $('end').textContent = `Year ${rows.length}`;
  const cross = rows.findIndex((r) => r.interest > r.put);
  $('cross').textContent =
    cross >= 0 ? `Interest passes what you put in during year ${cross + 1}` : '';
}

function drawTable(rows, infl) {
  $('rows').replaceChildren(
    ...rows.map((r, i) => {
      const tr = document.createElement('tr');
      for (const text of [
        String(i + 1),
        money.format(r.put),
        money.format(r.interest),
        money.format(r.balance),
        money.format(r.balance / (1 + infl / 100) ** (i + 1)),
      ]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
}

function drawCompare(inp) {
  const ids = ['rate-a', 'rate-b', 'rate-c'];
  const rates = ids.map((f) => Number($(f).value));
  if (!ids.every((f, k) => $(f).value !== '' && rates[k] >= 0 && rates[k] <= 100)) {
    $('lines').replaceChildren();
    $('verdict').textContent = 'Each rate is a percentage from 0 to 100.';
    return;
  }
  const runs = rates.map((r) => grow(r, inp));
  const top = Math.max(...runs.map((rows) => rows.at(-1)?.balance ?? 0)) || 1;
  const n = inp.years;
  const lines = runs.map((rows, k) => {
    const pts = [[0, 148 - (inp.start / top) * 140]];
    rows.forEach((r, i) => pts.push([((i + 1) / n) * 400, 148 - (r.balance / top) * 140]));
    return svg('polyline', {
      points: pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      class: ['a', 'b', 'c'][k],
    });
  });
  $('lines').replaceChildren(...grid(), ...lines);
  const finals = runs.map((rows) => rows.at(-1)?.balance ?? 0);
  $('lines').setAttribute(
    'aria-label',
    `Balance over ${n} years at ${rates.join(', ')}%: ${finals.map((f) => money.format(f)).join(', ')}`,
  );
  const lo = Math.min(...finals);
  const hi = Math.max(...finals);
  $('verdict').textContent =
    `After ${n} years: ${rates.map((r, k) => `${r}% → ${money.format(finals[k])}`).join(' · ')}.` +
    (hi > lo ? ` The gap is ${money.format(hi - lo)}.` : '');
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

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['growth', 'table', 'compare']) $(`panel-${t}`).hidden = t !== tab;
  const inp = read();
  const bad = check(inp);
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const id of ['final', 'put', 'earned', 'real']) $(id).textContent = '—';
    return;
  }
  const rows = grow(inp.rate, inp);
  const last = rows.at(-1) ?? { put: 0, interest: 0, balance: 0 };
  $('final-label').textContent = `After ${inp.years} ${inp.years === 1 ? 'year' : 'years'}`;
  $('final').textContent = money.format(last.balance);
  $('put').textContent = money.format(last.put);
  $('earned').textContent = money.format(last.interest);
  $('real').textContent = money.format(last.balance / (1 + inp.inflation / 100) ** inp.years);
  if (tab === 'growth') drawBars(rows);
  if (tab === 'table') drawTable(rows, inp.inflation);
  if (tab === 'compare') drawCompare(inp);
}

for (const f of FIELDS)
  $(f).addEventListener(f === 'often' ? 'change' : 'input', () => {
    save();
    update();
  });
$('inputs').addEventListener('submit', (e) => e.preventDefault());
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'growth';
    save();
    update();
  });

function applyProps(props) {
  /** @type {Intl.NumberFormatOptions} */
  const opts = { style: 'currency', currency: String(props.currency), maximumFractionDigits: 0 };
  try {
    money = new Intl.NumberFormat('en', opts);
  } catch {
    money = new Intl.NumberFormat('en', { ...opts, currency: 'USD' });
  }
  update();
}
dash.onProps(applyProps);
applyProps(dash.props);
