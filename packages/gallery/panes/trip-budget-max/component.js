// Trip money: a trip budget with dates and travellers, spending in several currencies at rates you
// type, budgets by category, a chart of each day against the daily budget and the share per person.
// Everything is kept in dash.storage; no rates are fetched.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const DAY = /^\d{4}-\d{2}-\d{2}/;
const MS = 86_400_000;
const CATS = ['Stay', 'Food', 'Transport', 'Activities', 'Shopping', 'Other'];
let home = 'USD';
let tab = 'spend';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (days, from = Date.now()) => dayKey(new Date(from + days * MS));
const at = (key) => new Date(`${key}T12:00:00`);
const span = (a, b) => Math.round((at(b).getTime() - at(a).getTime()) / MS) + 1;
const num = (text) => Number(String(text ?? '').replace(/[^\d.]/g, ''));
const short = (key) => at(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function fmt(value, currency, digits = 2) {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: digits })} ${currency}`;
  }
}
const money = (v, digits = 0) => fmt(v, home, digits);

const rawTrip = /** @type {any} */ (await dash.storage.get('trip').catch(() => undefined));
let trip = {
  name: String(rawTrip?.name ?? '').slice(0, 40) || 'My trip',
  budget: Number(rawTrip?.budget) > 0 ? Number(rawTrip.budget) : 2000,
  start: DAY.test(String(rawTrip?.start)) ? String(rawTrip.start).slice(0, 10) : plus(0),
  end: DAY.test(String(rawTrip?.end)) ? String(rawTrip.end).slice(0, 10) : plus(6),
  people: Math.min(20, Math.max(1, Math.round(Number(rawTrip?.people) || 1))),
};
if (trip.end < trip.start) trip.end = trip.start;
const rawCats = /** @type {any} */ (await dash.storage.get('cats').catch(() => undefined));
/** @type {Record<string, number>} */
const catBudget = Object.fromEntries(CATS.map((c) => [c, Math.max(0, Number(rawCats?.[c]) || 0)]));
const rawRates = await dash.storage.get('rates').catch(() => undefined);
/** @type {{ code: string, rate: number }[]} */
let rates = (Array.isArray(rawRates) ? rawRates : [])
  .filter((r) => r && /^[A-Z]{3}$/.test(String(r.code)) && Number(r.rate) > 0)
  .slice(0, 8)
  .map((r) => ({ code: String(r.code), rate: Number(r.rate) }));
const rawSpend = await dash.storage.get('spend').catch(() => undefined);
/** @type {{ id: string, d: string, a: number, cur: string, c: string, n: string }[]} */
let spend = (Array.isArray(rawSpend) ? rawSpend : [])
  .filter((x) => x && DAY.test(String(x.d)) && Number(x.a) > 0)
  .slice(-600)
  .map((x) => ({
    id: String(x.id ?? Math.random()).slice(0, 20),
    d: String(x.d).slice(0, 10),
    a: Number(x.a),
    cur: /^[A-Z]{3}$/.test(String(x.cur)) ? String(x.cur) : '',
    c: CATS.includes(x.c) ? x.c : 'Other',
    n: String(x.n ?? '').slice(0, 40),
  }));
const savedTab = await dash.storage.get('tab').catch(() => undefined);
if (['days', 'cats', 'money'].includes(String(savedTab))) tab = String(savedTab);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}
const put = (key, value) => dash.storage.set(key, value).catch(fail);

// An entry in the home currency; one in a currency with no rate counts as nothing and says so.
function inHome(x) {
  if (!x.cur || x.cur === home) return x.a;
  const r = rates.find((y) => y.code === x.cur);
  return r ? x.a * r.rate : NaN;
}

function remove(x) {
  spend = spend.filter((y) => y !== x);
  put('spend', spend);
  update();
}

function drawSpend() {
  $('list').replaceChildren(
    ...spend
      .slice()
      .reverse()
      .sort((a, b) => b.d.localeCompare(a.d))
      .slice(0, 60)
      .map((x) => {
        const li = el('li');
        const v = inHome(x);
        const foreign = x.cur && x.cur !== home;
        const amount = priv(el('span', Number.isFinite(v) ? money(v, 2) : 'No rate', 'num'));
        const btn = el('button', '×', 'x');
        btn.type = 'button';
        btn.setAttribute('aria-label', `Remove ${x.n || x.c}`);
        btn.addEventListener('click', () => remove(x));
        li.append(
          el('span', short(x.d), 'sub'),
          el('span', x.c, 'chip'),
          priv(el('span', x.n || x.c, 'grow')),
          ...(foreign ? [priv(el('span', fmt(x.a, x.cur), 'sub'))] : []),
          amount,
          btn,
        );
        return li;
      }),
  );
  if (spend.length === 0)
    $('list').replaceChildren(
      el('li', 'Nothing spent yet. Add what you pay, in any currency.', 'muted'),
    );
}

function drawDays(total, daily) {
  const keys = Array.from({ length: Math.min(total, 60) }, (_, i) =>
    plus(i, at(trip.start).getTime()),
  );
  const sums = keys.map((k) =>
    spend.filter((x) => x.d === k).reduce((s, x) => s + (inHome(x) || 0), 0),
  );
  const top = Math.max(daily * 1.2, ...sums, 1);
  const w = 400 / keys.length;
  const y = (v) => 148 - (v / top) * 140;
  $('days').replaceChildren(
    ...sums.map((v, i) =>
      svg('rect', {
        x: i * w + Math.min(3, w * 0.15),
        y: y(v),
        width: w - Math.min(6, w * 0.3),
        height: 148 - y(v),
        class: v > daily ? 'over' : 'in',
      }),
    ),
    svg('line', { x1: 0, x2: 400, y1: y(daily), y2: y(daily), class: 'daily' }),
  );
  const over = sums.filter((v) => v > daily).length;
  const spentDays = sums.filter((v) => v > 0);
  $('days').setAttribute(
    'aria-label',
    `Spending on each of ${keys.length} days against a daily budget of ${money(daily)}; ${over} days over`,
  );
  $('d0').textContent = short(keys[0]);
  $('d1').textContent = short(keys.at(-1) ?? keys[0]);
  $('days-note').textContent =
    `Daily budget ${money(daily)} (dashed). ${spentDays.length ? `Average ${money(spentDays.reduce((s, v) => s + v, 0) / spentDays.length)} on days with spending` : 'No spending yet'}${over ? `, ${over} ${over === 1 ? 'day' : 'days'} over` : ''}.`;
}

function drawCats() {
  const sums = Object.fromEntries(
    CATS.map((c) => [c, spend.filter((x) => x.c === c).reduce((s, x) => s + (inHome(x) || 0), 0)]),
  );
  $('cats').replaceChildren(
    ...CATS.map((c) => {
      const li = el('li');
      const limit = catBudget[c];
      const track = el('span', undefined, 'track');
      const fill = el('i', undefined, limit > 0 && sums[c] > limit ? 'over' : '');
      const top = Math.max(limit, ...Object.values(sums), 1);
      fill.style.width = `${(sums[c] / (limit > 0 ? Math.max(limit, sums[c]) : top)) * 100}%`;
      track.append(fill);
      const input = el('input');
      input.inputMode = 'decimal';
      input.placeholder = 'No limit';
      input.value = limit > 0 ? String(limit) : '';
      input.setAttribute('aria-label', `${c} budget`);
      input.addEventListener('change', () => {
        catBudget[c] = num(input.value) || 0;
        put('cats', catBudget);
        update();
      });
      li.append(
        el('span', c, 'label'),
        track,
        priv(el('span', money(sums[c]), 'num')),
        el('span', 'of', 'sub'),
        input,
      );
      return li;
    }),
  );
  const planned = CATS.reduce((s, c) => s + catBudget[c], 0);
  $('cats-note').textContent =
    planned > 0
      ? `Category budgets add up to ${money(planned)} of the ${money(trip.budget)} trip budget.`
      : 'Give a category a budget to see when it runs over.';
}

function drawRates() {
  $('rates').replaceChildren(
    ...rates.map((r) => {
      const li = el('li');
      const input = el('input');
      input.inputMode = 'decimal';
      input.value = String(r.rate);
      input.setAttribute('aria-label', `One ${r.code} in ${home}`);
      input.addEventListener('change', () => {
        const v = num(input.value);
        if (v > 0) r.rate = v;
        put('rates', rates);
        update();
      });
      const btn = el('button', '×', 'x');
      btn.type = 'button';
      btn.setAttribute('aria-label', `Remove ${r.code}`);
      btn.addEventListener('click', () => {
        rates = rates.filter((y) => y !== r);
        put('rates', rates);
        fillSelects();
        update();
      });
      const used = spend.filter((x) => x.cur === r.code).length;
      li.append(
        el('b', `1 ${r.code} =`),
        input,
        el('span', home, 'sub'),
        el('span', `${used} ${used === 1 ? 'entry' : 'entries'}`, 'sub grow'),
        btn,
      );
      return li;
    }),
  );
  if (rates.length === 0)
    $('rates').replaceChildren(
      el('li', `Only ${home} so far. Add the currencies you pay in.`, 'muted'),
    );
  $('add-cur').hidden = rates.length >= 8;
}

function fillSelects() {
  const cur = $('a-cur').value;
  $('a-cur').replaceChildren(
    ...[home, ...rates.map((r) => r.code).filter((c) => c !== home)].map((c) => {
      const o = el('option', c);
      o.value = c;
      return o;
    }),
  );
  if ([...$('a-cur').options].some((o) => o.value === cur)) $('a-cur').value = cur;
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['spend', 'days', 'cats', 'money']) $(`panel-${t}`).hidden = t !== tab;
  const today = dayKey(new Date());
  const total = span(trip.start, trip.end);
  const spent = spend.reduce((s, x) => s + (inHome(x) || 0), 0);
  const left = trip.budget - spent;
  const remaining = today < trip.start ? total : today > trip.end ? 0 : span(today, trip.end);
  $('name').textContent = trip.name;
  const where =
    today < trip.start
      ? `starts ${short(trip.start)}`
      : today > trip.end
        ? 'over'
        : `day ${span(trip.start, today)} of ${total}`;
  $('dates').textContent =
    `${short(trip.start)} – ${short(trip.end)} · ${where} · ${trip.people} ${trip.people === 1 ? 'person' : 'people'}`;
  $('left-label').textContent = left < 0 ? 'Over budget' : `Left of ${money(trip.budget)}`;
  $('left').textContent = money(Math.abs(left));
  $('spent').textContent = money(spent);
  $('per-day').textContent = left > 0 && remaining > 0 ? money(left / remaining) : '—';
  $('per-person').textContent = money(spent / trip.people);
  const missing = spend.filter((x) => !Number.isFinite(inHome(x))).length;
  if (missing) {
    $('error').textContent =
      `${missing} ${missing === 1 ? 'entry has' : 'entries have'} a currency with no rate and ${missing === 1 ? 'is' : 'are'} not counted.`;
    $('error').hidden = false;
  } else $('error').hidden = true;
  if (tab === 'spend') drawSpend();
  if (tab === 'days') drawDays(total, trip.budget / total);
  if (tab === 'cats') drawCats();
  if (tab === 'money') drawRates();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = num($('a-amount').value);
  const d = $('a-date').value;
  if (!(a > 0) || !DAY.test(d)) return;
  spend.push({
    id: Date.now().toString(36),
    d,
    a: Math.round(a * 100) / 100,
    cur: $('a-cur').value,
    c: CATS.includes($('a-cat').value) ? $('a-cat').value : 'Other',
    n: String($('a-note').value).trim().slice(0, 40),
  });
  spend = spend.slice(-600);
  $('a-amount').value = '';
  $('a-note').value = '';
  put('spend', spend);
  update();
});
$('add-cur').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = String($('c-code').value).trim().toUpperCase();
  const rate = num($('c-rate').value);
  if (!/^[A-Z]{3}$/.test(code) || !(rate > 0) || code === home) return;
  rates = [...rates.filter((r) => r.code !== code), { code, rate }].slice(0, 8);
  $('c-code').value = '';
  $('c-rate').value = '';
  put('rates', rates);
  fillSelects();
  update();
});
$('edit').addEventListener('click', () => {
  const open = $('trip').hidden;
  $('trip').hidden = !open;
  $('edit').textContent = open ? 'Close' : 'Edit trip';
  $('edit').setAttribute('aria-expanded', String(open));
  if (open) {
    $('t-name').value = trip.name;
    $('t-budget').value = String(trip.budget);
    $('t-start').value = trip.start;
    $('t-end').value = trip.end;
    $('t-people').value = String(trip.people);
  }
});
$('trip').addEventListener('submit', (e) => {
  e.preventDefault();
  const budget = num($('t-budget').value);
  const start = $('t-start').value;
  const end = $('t-end').value;
  if (!(budget > 0) || !DAY.test(start) || !DAY.test(end)) return;
  trip = {
    name: String($('t-name').value).trim().slice(0, 40) || 'My trip',
    budget,
    start,
    end: end < start ? start : end,
    people: Math.min(20, Math.max(1, Math.round(num($('t-people').value) || 1))),
  };
  put('trip', trip);
  $('trip').hidden = true;
  $('edit').textContent = 'Edit trip';
  $('edit').setAttribute('aria-expanded', 'false');
  update();
});
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'spend';
    dash.storage.set('tab', tab).catch(() => undefined);
    update();
  });

for (const c of CATS) $('a-cat').append(el('option', c));
$('a-date').value = dayKey(new Date());

function applyProps(props) {
  home = /^[A-Z]{3}$/.test(String(props.currency)) ? String(props.currency) : 'USD';
  fillSelects();
  update();
}
dash.onProps(applyProps);
applyProps(dash.props);
