// Plans financial independence for three spending scenarios: each one's target (spending ÷
// withdrawal rate), saving (income − spending), years and age at independence, a chart of the
// paths, a savings-rate table and the coast number. Inputs are kept in dash.storage. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const FIELDS = ['age', 'have', 'income', 'ret', 'wr', 'coast'];
const DEFAULTS = { age: '30', have: '60000', income: '70000', ret: '5', wr: '4', coast: '60' };
const COLORS = ['ink', 'lime', 'grey'];
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let tab = 'chart';
let scen = [
  { name: 'Lean', spend: 30000 },
  { name: 'Planned', spend: 42000 },
  { name: 'Comfortable', spend: 55000 },
];

const stored = /** @type {any} */ (await dash.storage.get('plan').catch(() => undefined));
for (const f of FIELDS) {
  const v = stored?.[f];
  $(f).value = typeof v === 'string' && v.length < 16 ? v : DEFAULTS[f];
}
if (Array.isArray(stored?.scen) && stored.scen.length === 3)
  scen = stored.scen.map((s, i) => ({
    name: String(s?.name ?? '').slice(0, 24) || `Scenario ${i + 1}`,
    spend: Math.max(0, Number(s?.spend) || 0),
  }));
if (['chart', 'rate', 'coast'].includes(stored?.tab)) tab = stored.tab;

const num = (id) => Number(String($(id).value).replace(/[^\d.]/g, ''));
const yrs = (n) =>
  n === null ? 'Over 60 yrs' : n === 0 ? 'Now' : `${n} ${n === 1 ? 'yr' : 'yrs'}`;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Balances by year from now, stopping at the target or after 60 years.
function path(have, save, ret, target) {
  const out = [have];
  let bal = have;
  while (bal < target && out.length <= 60) {
    bal = bal * (1 + ret / 100) + save;
    out.push(bal);
  }
  return { out, years: bal >= target ? out.length - 1 : null };
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const inputs = Object.fromEntries(FIELDS.map((f) => [f, String($(f).value).slice(0, 15)]));
    dash.storage
      .set('plan', { ...inputs, scen, tab })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

/** @type {{ save: HTMLElement, need: HTMLElement, years: HTMLElement, age: HTMLElement }[]} */
const cells = [];
$('scenarios').replaceChildren(
  ...scen.map((s, i) => {
    const tr = el('tr');
    const name = el('input');
    name.value = s.name;
    name.maxLength = 24;
    name.setAttribute('aria-label', `Scenario ${i + 1} name`);
    name.addEventListener('input', () => {
      s.name = name.value.slice(0, 24);
      save();
      update();
    });
    const spend = el('input');
    spend.inputMode = 'decimal';
    spend.value = String(s.spend);
    spend.setAttribute('aria-label', `${s.name} spending a year`);
    spend.addEventListener('input', () => {
      s.spend = Number(spend.value.replace(/[^\d.]/g, '')) || 0;
      save();
      update();
    });
    const nameCell = el('td');
    const wrap = el('div', undefined, 'nm');
    wrap.append(el('i', undefined, `key ${COLORS[i]}`), name);
    nameCell.append(wrap);
    const spendCell = el('td');
    spendCell.append(spend);
    const c = {
      save: el('td'),
      need: el('td'),
      years: el('td', undefined, 'strong'),
      age: el('td'),
    };
    cells.push(c);
    tr.append(nameCell, spendCell, c.save, c.need, c.years, c.age);
    return tr;
  }),
);

function drawChart(runs, targets, age) {
  const span = Math.max(5, ...runs.map((r) => r.out.length - 1));
  const top = Math.max(...targets, ...runs.flatMap((r) => r.out)) * 1.05 || 1;
  const y = (v) => 148 - (v / top) * 140;
  const x = (i) => (i / span) * 400;
  const parts = [];
  runs.forEach((r, k) => {
    parts.push(
      svg('line', {
        x1: 0,
        x2: 400,
        y1: y(targets[k]),
        y2: y(targets[k]),
        class: `target ${COLORS[k]}`,
      }),
    );
    parts.push(
      svg('polyline', {
        points: r.out.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
        class: COLORS[k],
      }),
    );
  });
  $('chart').replaceChildren(...parts);
  $('chart').setAttribute(
    'aria-label',
    `Invested balance over ${span} years for ${scen.length} scenarios, each reaching its dashed target line`,
  );
  $('ax0').textContent = `Now · age ${age}`;
  $('ax1').textContent = `${Math.round(span / 2)} yrs`;
  $('ax2').textContent = `${span} yrs · age ${age + span}`;
  $('legend').replaceChildren(
    ...scen.map((s, k) => {
      const span2 = el('span');
      span2.append(
        el('i', undefined, `key ${COLORS[k]}`),
        el('span', `${s.name || 'Scenario'}: ${yrs(runs[k].years)}`),
      );
      return span2;
    }),
  );
}

function drawRates(inp) {
  $('rates').replaceChildren(
    ...[10, 20, 30, 40, 50, 60, 70, 80].map((sr) => {
      const spend = inp.income * (1 - sr / 100);
      const target = spend / (inp.wr / 100);
      const r = path(inp.have, inp.income - spend, inp.ret, target);
      const tr = el('tr');
      tr.append(
        el('td', `${sr}%`),
        el('td', money.format(spend)),
        el('td', money.format(target)),
        el('td', yrs(r.years)),
        el('td', r.years === null ? '—' : String(inp.age + r.years)),
      );
      return tr;
    }),
  );
}

function drawCoast(inp, targets) {
  const years = Math.max(0, inp.coast - inp.age);
  $('coast-note').textContent =
    `Coast number: what you need invested now so that, saving nothing more, growth alone reaches the target by age ${inp.coast}.`;
  $('coast-list').replaceChildren(
    ...scen.map((s, k) => {
      const need = targets[k] / (1 + inp.ret / 100) ** years;
      const li = el('li');
      const left = need - inp.have;
      li.append(
        el('i', undefined, `key ${COLORS[k]}`),
        el('span', s.name || 'Scenario', 'grow'),
        el('span', money.format(need), 'num'),
        el(
          'span',
          left <= 0 ? 'Reached' : `${money.format(left)} to go`,
          left <= 0 ? 'tag' : 'sub',
        ),
      );
      return li;
    }),
  );
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['chart', 'rate', 'coast']) $(`panel-${t}`).hidden = t !== tab;
  const inp = {
    age: Math.round(Number($('age').value)),
    have: num('have') || 0,
    income: num('income'),
    ret: Number($('ret').value),
    wr: Number($('wr').value),
    coast: Math.round(Number($('coast').value)),
  };
  const bad = !(inp.age >= 0 && inp.age <= 100)
    ? 'Age goes from 0 to 100'
    : !(inp.income > 0)
      ? 'Type your income after tax'
      : !(inp.ret >= 0 && inp.ret <= 20)
        ? 'The return goes from 0 to 20%'
        : !(inp.wr >= 1 && inp.wr <= 10)
          ? 'The withdrawal rate goes from 1 to 10%'
          : !(inp.coast > inp.age && inp.coast <= 100)
            ? 'Coast to an age after your age now'
            : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) {
    for (const c of cells) for (const td of Object.values(c)) td.textContent = '—';
    return;
  }
  const targets = scen.map((s) => s.spend / (inp.wr / 100));
  const runs = scen.map((s, k) =>
    path(inp.have, Math.max(0, inp.income - s.spend), inp.ret, targets[k]),
  );
  scen.forEach((s, k) => {
    const saves = inp.income - s.spend;
    cells[k].save.textContent =
      saves > 0 ? `${money.format(saves)} · ${Math.round((saves / inp.income) * 100)}%` : 'Nothing';
    cells[k].need.textContent = s.spend > 0 ? money.format(targets[k]) : '—';
    cells[k].years.textContent = s.spend > 0 ? yrs(runs[k].years) : '—';
    cells[k].age.textContent =
      s.spend > 0 && runs[k].years !== null ? String(inp.age + runs[k].years) : '—';
  });
  if (tab === 'chart') drawChart(runs, targets, inp.age);
  if (tab === 'rate') drawRates(inp);
  if (tab === 'coast') drawCoast(inp, targets);
}

for (const f of FIELDS)
  $(f).addEventListener('input', () => {
    save();
    update();
  });
$('inputs').addEventListener('submit', (e) => e.preventDefault());
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'chart';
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
