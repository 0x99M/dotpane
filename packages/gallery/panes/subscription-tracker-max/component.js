// Subscriptions in any currency, kept in dash.storage: totals in the main currency from rates
// set in the pane settings, yearly cost by category as a bar chart, and a renewals calendar.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CODE = /^[A-Z]{3}$/u;
const MAX = 80;
const PER_MONTH = { week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };
const CYCLE = { week: 'week', month: 'month', quarter: 'quarter', year: 'year' };
const LABEL = { week: 'a week', month: 'a month', quarter: 'a quarter', year: 'a year' };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}
// The k-th renewal from the stored date (k = 0 is the stored date itself).
function nth(sub, k) {
  const start = parseDay(sub.next);
  if (sub.cycle === 'week') return addDays(start, 7 * k);
  return addMonths(start, k * (sub.cycle === 'year' ? 12 : sub.cycle === 'quarter' ? 3 : 1));
}
// Every renewal from `from` to `to`, both included.
function renewals(sub, from, to) {
  const out = [];
  for (let k = 0; k < 6000; k += 1) {
    const d = nth(sub, k);
    if (d > to) break;
    if (d >= from) out.push(d);
  }
  return out;
}
const nextRenewal = (sub) => renewals(sub, today(), addDays(today(), 400))[0] ?? today();

function settingsFrom(props) {
  const main = CODE.test(String(props.currency)) ? String(props.currency) : 'USD';
  const rates = { [main]: 1 };
  for (const line of Array.isArray(props.rates) ? props.rates : []) {
    const m = /^\s*([a-z]{3})\s*[=:]\s*(\d+(?:[.,]\d+)?)\s*$/iu.exec(String(line));
    const rate = m ? Number(m[2].replace(',', '.')) : 0;
    if (m && rate > 0 && m[1].toUpperCase() !== main) rates[m[1].toUpperCase()] = rate;
  }
  const raw = Array.isArray(props.categories) ? props.categories : [];
  const cats = [...new Set(raw.map((c) => str(String(c), 24)).filter((c) => c !== ''))].slice(
    0,
    20,
  );
  return { main, rates, cats: cats.length > 0 ? cats : ['Other'] };
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (s) =>
        isObj(s) &&
        str(s.name, 40) !== '' &&
        Number.isFinite(s.cost) &&
        s.cost >= 0 &&
        typeof s.next === 'string' &&
        DATE.test(s.next),
    )
    .map((s, i) => ({
      id: Number.isFinite(s.id) ? s.id : i + 1,
      name: str(s.name, 40),
      cost: s.cost,
      cur: CODE.test(String(s.cur)) ? String(s.cur) : '',
      cycle: CYCLE[s.cycle] ?? 'month',
      next: s.next,
      cat: str(s.cat, 24),
    }))
    .slice(0, MAX);
}

let set = settingsFrom(dash.props);
let subs = [];
try {
  subs = clean(await dash.storage.get('subs'));
} catch (err) {
  dash.log('could not read subscriptions:', err.code ?? err);
}
let view = 'list';
let editing = 0;
let month = new Date(today().getFullYear(), today().getMonth(), 1);
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('subs', subs).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function money(n, cur) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(n);
  } catch {
    return `${n.toFixed(2)} ${cur}`;
  }
}
const curOf = (s) => s.cur || set.main;
// The price in the main currency, or null when there is no rate for the currency.
const inMain = (s, n = s.cost) => (set.rates[curOf(s)] ? n * set.rates[curOf(s)] : null);
const catOf = (s) =>
  set.cats.includes(s.cat)
    ? s.cat
    : (set.cats.find((c) => c === 'Other') ?? set.cats[set.cats.length - 1]);
const fmtDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function priv(e) {
  e.dataset.dashPrivate = '';
  return e;
}
function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function renderStats() {
  let monthly = 0;
  for (const s of subs) monthly += (inMain(s) ?? 0) * PER_MONTH[s.cycle];
  const now = today();
  const end = addDays(now, 30);
  let soon = 0;
  for (const s of subs) soon += (inMain(s) ?? 0) * renewals(s, now, end).length;
  $('s-month').textContent = money(monthly, set.main);
  $('s-year').textContent = money(monthly * 12, set.main);
  $('s-soon').textContent = money(soon, set.main);
  const missing = [...new Set(subs.filter((s) => inMain(s) === null).map(curOf))];
  $('note').textContent =
    missing.length > 0
      ? `No rate for ${missing.join(', ')}: add ${missing[0]}=rate in the pane settings to count it.`
      : subs.length === 0
        ? 'No subscriptions yet. Add one with the form.'
        : '';
}

function renderList() {
  const soon = addDays(today(), 7);
  const rows = subs
    .map((s) => ({ s, d: nextRenewal(s) }))
    .sort((a, b) => a.d.getTime() - b.d.getTime());
  $('list').replaceChildren(
    ...rows.map(({ s, d }) => {
      const li = el('li', d <= soon ? 'soon' : '');
      const days = Math.round((d.getTime() - today().getTime()) / 86400000);
      const whenText = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
      const price = priv(el('span', 'price', money(s.cost, curOf(s))));
      const main = inMain(s);
      price.append(
        el(
          'small',
          '',
          curOf(s) !== set.main && main !== null
            ? `≈ ${money(main, set.main)} ${LABEL[s.cycle]}`
            : LABEL[s.cycle],
        ),
      );
      const edit = el('button', 'edit', 'Edit');
      edit.type = 'button';
      edit.setAttribute('aria-label', `Edit ${s.name}`);
      edit.addEventListener('click', () => fill(s));
      li.append(
        priv(el('span', 'name', s.name)),
        price,
        edit,
        el('span', 'sub', `${catOf(s)} · renews ${whenText}, ${fmtDate.format(d)}`),
      );
      return li;
    }),
  );
}

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderChart() {
  const totals = new Map();
  for (const s of subs) {
    const main = inMain(s);
    if (main !== null)
      totals.set(catOf(s), (totals.get(catOf(s)) ?? 0) + main * PER_MONTH[s.cycle] * 12);
  }
  const rows = [...totals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const all = rows.reduce((n, [, v]) => n + v, 0);
  const svg = $('chart');
  const w = 480;
  const rowH = 30;
  const labelW = 120;
  const valueW = 120;
  const h = Math.max(rows.length, 1) * rowH;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const top = rows[0]?.[1] ?? 1;
  const nodes = [];
  rows.forEach(([cat, v], i) => {
    const y = i * rowH;
    const barW = Math.max(2, ((w - labelW - valueW) * v) / top);
    nodes.push(
      svgEl('text', { x: 0, y: y + 19 }, cat.length > 16 ? `${cat.slice(0, 15)}…` : cat),
      svgEl('rect', {
        class: 'track',
        x: labelW,
        y: y + 6,
        width: w - labelW - valueW,
        height: 18,
        rx: 4,
      }),
      svgEl('rect', {
        class: i === 0 ? 'bar top' : 'bar',
        x: labelW,
        y: y + 6,
        width: barW,
        height: 18,
        rx: 4,
      }),
      svgEl('text', { x: w - valueW + 8, y: y + 19 }, `${money(v, set.main)}`),
      svgEl(
        'text',
        { class: 'muted', x: w - 4, y: y + 19, 'text-anchor': 'end' },
        `${Math.round((v / all) * 100)}%`,
      ),
    );
  });
  if (rows.length === 0)
    nodes.push(svgEl('text', { class: 'muted', x: 0, y: 19 }, 'Nothing to chart yet.'));
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    rows.length > 0
      ? `Yearly cost by category: ${rows.map(([c, v]) => `${c} ${money(v, set.main)}`).join(', ')}`
      : 'Yearly cost by category: nothing yet',
  );
}

function renderCal() {
  const now = today();
  const first = month;
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const from = first < now ? now : first;
  $('mname').textContent = fmtMonth.format(first);
  $('prev').disabled = first <= new Date(now.getFullYear(), now.getMonth(), 1);
  const hits = [];
  for (const s of subs) for (const d of renewals(s, from, last)) hits.push({ s, d });
  hits.sort((a, b) => a.d.getTime() - b.d.getTime());
  const total = hits.reduce((n, h) => n + (inMain(h.s) ?? 0), 0);
  $('mtotal').textContent = `${money(total, set.main)} due`;
  const byDay = new Map();
  for (const h of hits) byDay.set(h.d.getDate(), [...(byDay.get(h.d.getDate()) ?? []), h]);
  const cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => el('span', 'dow', d));
  const lead = (first.getDay() + 6) % 7;
  for (let i = 0; i < lead; i += 1) cells.push(el('span', ''));
  for (let day = 1; day <= last.getDate(); day += 1) {
    const d = new Date(first.getFullYear(), first.getMonth(), day);
    const here = byDay.get(day) ?? [];
    const cls = [
      'd',
      d < now ? 'past' : '',
      dayKey(d) === dayKey(now) ? 'today' : '',
      here.length ? 'hit' : '',
    ];
    const cell = el('span', cls.filter(Boolean).join(' '), String(day));
    if (here.length > 0) {
      cell.append(
        priv(el('span', '', here.length === 1 ? here[0].s.name : `${here.length} renewals`)),
      );
      cell.title = here.map((h) => `${h.s.name}: ${money(h.s.cost, curOf(h.s))}`).join('\n');
    }
    cells.push(cell);
  }
  $('cal').replaceChildren(...cells);
  $('mlist').replaceChildren(
    ...hits.map((h) => {
      const li = el('li');
      li.append(
        el('span', 'dt', fmtDate.format(h.d)),
        priv(el('span', 'nm', h.s.name)),
        priv(el('span', 'am', money(h.s.cost, curOf(h.s)))),
      );
      return li;
    }),
  );
}

function renderForm() {
  const curs = [...new Set([...Object.keys(set.rates), ...subs.map(curOf)])];
  const cur = $('cur').value;
  $('cur').replaceChildren(...curs.map((c) => option(c, c)));
  $('cur').value = curs.includes(cur) ? cur : set.main;
  const cat = $('cat').value;
  $('cat').replaceChildren(...set.cats.map((c) => option(c, c)));
  $('cat').value = set.cats.includes(cat) ? cat : set.cats[0];
  $('ftitle').textContent = editing ? 'Edit subscription' : 'Add a subscription';
  $('submit').textContent = editing ? 'Save' : 'Add';
  $('cancel').hidden = !editing;
  $('del').hidden = !editing;
  if (!$('next').value) $('next').value = dayKey(today());
}

function fill(s) {
  editing = s.id;
  renderForm();
  $('name').value = s.name;
  $('cost').value = String(s.cost);
  $('cur').value = curOf(s);
  $('cycle').value = s.cycle;
  $('next').value = dayKey(nextRenewal(s));
  $('cat').value = catOf(s);
  $('name').focus();
}

function reset() {
  editing = 0;
  $('name').value = '';
  $('cost').value = '';
  $('next').value = dayKey(today());
  renderForm();
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  $('v-list').hidden = view !== 'list';
  $('v-chart').hidden = view !== 'chart';
  $('v-cal').hidden = view !== 'cal';
  renderStats();
  if (view === 'list') renderList();
  else if (view === 'chart') renderChart();
  else renderCal();
  renderForm();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'list';
    render();
  });
$('prev').addEventListener('click', () => {
  month = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  render();
});
$('nextm').addEventListener('click', () => {
  month = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  render();
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const cost = Number($('cost').value);
  const next = String($('next').value);
  if (name === '' || !Number.isFinite(cost) || cost < 0 || !DATE.test(next)) return;
  const data = {
    name,
    cost: Math.round(cost * 100) / 100,
    cur: CODE.test($('cur').value) ? $('cur').value : set.main,
    cycle: CYCLE[$('cycle').value] ?? 'month',
    next,
    cat: str($('cat').value, 24),
  };
  const s = subs.find((x) => x.id === editing);
  if (s) Object.assign(s, data);
  else if (subs.length < MAX) subs.push({ id: Math.max(0, ...subs.map((x) => x.id)) + 1, ...data });
  save();
  reset();
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  reset();
  render();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  subs = subs.filter((x) => x.id !== editing);
  save();
  reset();
  render();
});

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  set = settingsFrom(props);
  render();
});
render();
atMidnight();
