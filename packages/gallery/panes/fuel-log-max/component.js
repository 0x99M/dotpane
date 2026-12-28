// A fuel book for several vehicles kept in dash.storage: fill-ups with odometer, fuel, cost and
// whether the tank was filled. Consumption is measured between full tanks (partial fills are added
// to the next full one), charted over time, with monthly spending, totals and a CSV. No network.

// Files: a pane's frame can't download, so a file link shows its text to copy (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[download]') ?? null);
  if (link === null || !link.href.startsWith('data:')) return;
  event.preventDefault();
  const text = decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1));
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', link.download || 'Export');
  box.style.cssText =
    'position:fixed;inset:8px;display:flex;flex-direction:column;gap:6px;padding:10px;z-index:9;' +
    'background:var(--dash-bg,#fff);color:var(--dash-text,#17191c);border:1px solid #c3c8d0;border-radius:8px';
  const head = document.createElement('p');
  head.style.cssText = 'margin:0;font-size:12px';
  head.textContent = `${link.download || 'Export'}: select all and copy, then paste into a file.`;
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.value = text;
  area.style.cssText = 'flex:1;min-height:0;font:12px ui-monospace,monospace;resize:none';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.alignSelf = 'flex-end';
  close.addEventListener('click', () => box.remove());
  box.append(head, area, close);
  document.body.append(box);
  area.focus();
  area.select();
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const DAY = /^\d{4}-\d{2}-\d{2}/;
const UNITS = {
  'km and litres': {
    dist: 'km',
    vol: 'L',
    rate: (l, d) => (l / d) * 100,
    label: 'L/100 km',
    lowBetter: true,
  },
  'miles and US gallons': {
    dist: 'mi',
    vol: 'gal',
    rate: (g, d) => d / g,
    label: 'mpg',
    lowBetter: false,
  },
  'miles and UK gallons': {
    dist: 'mi',
    vol: 'gal',
    rate: (g, d) => d / g,
    label: 'mpg',
    lowBetter: false,
  },
};
let units = UNITS['km and litres'];
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' });
let whole = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});
let tab = 'log';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (text) => Number(String(text ?? '').replace(/[^\d.]/g, ''));
const one = (n) => n.toLocaleString('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const short = (key) =>
  new Date(`${key}T12:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });

const rawCars = await dash.storage.get('cars').catch(() => undefined);
/** @type {{ id: string, name: string }[]} */
let cars = (Array.isArray(rawCars) ? rawCars : [])
  .filter((c) => c && c.id)
  .slice(0, 6)
  .map((c) => ({
    id: String(c.id).slice(0, 20),
    name: String(c.name ?? '').slice(0, 30) || 'Vehicle',
  }));
if (cars.length === 0) cars = [{ id: 'car1', name: 'My car' }];
const rawFills = await dash.storage.get('fills').catch(() => undefined);
/** @type {{ id: string, car: string, d: string, odo: number, vol: number, cost: number, full: boolean }[]} */
let fills = (Array.isArray(rawFills) ? rawFills : [])
  .filter((f) => f && DAY.test(String(f.d)) && Number(f.odo) >= 0 && Number(f.vol) > 0)
  .slice(-1200)
  .map((f) => ({
    id: String(f.id ?? Math.random()).slice(0, 20),
    car: String(f.car ?? cars[0].id),
    d: String(f.d).slice(0, 10),
    odo: Number(f.odo),
    vol: Number(f.vol),
    cost: Math.max(0, Number(f.cost) || 0),
    full: f.full !== false,
  }));
const rawView = /** @type {any} */ (await dash.storage.get('view').catch(() => undefined));
let car = cars.some((c) => c.id === rawView?.car) ? rawView.car : cars[0].id;
if (['use', 'spend', 'all'].includes(rawView?.tab)) tab = rawView.tab;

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

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}
const saveView = () => dash.storage.set('view', { car, tab }).catch(() => undefined);

// Legs between full tanks: the fuel put in after one full tank up to the next, over the distance.
function stats(carId) {
  const list = fills.filter((f) => f.car === carId).sort((a, b) => a.odo - b.odo);
  const legs = [];
  let lastFull = null;
  let fuel = 0;
  let cost = 0;
  for (const f of list) {
    if (lastFull === null) {
      if (f.full) lastFull = f;
      continue;
    }
    fuel += f.vol;
    cost += f.cost;
    if (f.full) {
      const dist = f.odo - lastFull.odo;
      if (dist > 0) legs.push({ f, dist, fuel, cost, rate: units.rate(fuel, dist) });
      lastFull = f;
      fuel = 0;
      cost = 0;
    }
  }
  const dist = legs.reduce((s, l) => s + l.dist, 0);
  const vol = legs.reduce((s, l) => s + l.fuel, 0);
  const legCost = legs.reduce((s, l) => s + l.cost, 0);
  const allVol = list.reduce((s, f) => s + f.vol, 0);
  const allCost = list.reduce((s, f) => s + f.cost, 0);
  return {
    list,
    legs,
    dist,
    avg: dist > 0 ? units.rate(vol, dist) : null,
    perDist: dist > 0 && legCost > 0 ? legCost / dist : null,
    price: allVol > 0 && allCost > 0 ? allCost / allVol : null,
    allCost,
  };
}

function drawLog(s) {
  const legOf = new Map(s.legs.map((l) => [l.f, l]));
  $('list').replaceChildren(
    ...s.list
      .slice()
      .reverse()
      .slice(0, 80)
      .map((f) => {
        const li = el('li');
        const leg = legOf.get(f);
        const btn = el('button', '×', 'x');
        btn.type = 'button';
        btn.setAttribute('aria-label', `Remove the fill-up at ${f.odo}`);
        btn.addEventListener('click', () => {
          fills = fills.filter((x) => x !== f);
          dash.storage.set('fills', fills).catch(fail);
          update();
        });
        li.append(
          el('span', short(f.d), 'sub'),
          el('span', `${f.odo.toLocaleString('en')} ${units.dist}`, 'sub'),
          el(
            'span',
            `${one(f.vol)} ${units.vol}${f.cost > 0 ? ` · ${money.format(f.cost)}` : ''}${f.full ? '' : ' · part'}`,
            'grow',
          ),
          el('span', leg ? `${one(leg.rate)} ${units.label}` : f.full ? '' : '…', 'num'),
          btn,
        );
        return li;
      }),
  );
  if (s.list.length === 0)
    $('list').replaceChildren(
      el('li', 'Add a fill-up: the odometer reading, the fuel and what you paid.', 'muted'),
    );
  const csv = [
    'date,odometer,fuel,cost,full tank',
    ...s.list.map((f) => `${f.d},${f.odo},${f.vol},${f.cost.toFixed(2)},${f.full ? 'yes' : 'no'}`),
  ].join('\n');
  $('csv').href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  $('csv').download =
    `fuel-${(cars.find((c) => c.id === car)?.name ?? 'log').replace(/[^\w-]+/g, '-').toLowerCase()}.csv`;
}

function drawUse(s) {
  const legs = s.legs.slice(-40);
  if (legs.length === 0) {
    $('use-chart').replaceChildren();
    $('use-chart').setAttribute('aria-label', 'No consumption yet');
    $('u0').textContent = '';
    $('u1').textContent = '';
    $('use-note').textContent = 'Consumption shows after two full tanks.';
    return;
  }
  const vals = legs.map((l) => l.rate);
  const hi = Math.max(...vals) * 1.1;
  const lo = Math.min(...vals) * 0.85;
  const x = (i) => (legs.length < 2 ? 200 : (i / (legs.length - 1)) * 400);
  const y = (v) => 146 - ((v - lo) / (hi - lo || 1)) * 140;
  const avg = s.avg ?? 0;
  $('use-chart').replaceChildren(
    svg('line', { x1: 0, x2: 400, y1: y(avg), y2: y(avg), class: 'avg' }),
    svg('polyline', {
      points: vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
    }),
    ...vals.map((v, i) => svg('circle', { cx: x(i), cy: y(v), r: 3, class: 'dot' })),
  );
  $('use-chart').setAttribute(
    'aria-label',
    `Consumption for the last ${legs.length} tanks, from ${one(Math.min(...vals))} to ${one(Math.max(...vals))} ${units.label}`,
  );
  $('u0').textContent = short(legs[0].f.d);
  $('u1').textContent = short(legs.at(-1)?.f.d ?? legs[0].f.d);
  const best = units.lowBetter ? Math.min(...vals) : Math.max(...vals);
  const worst = units.lowBetter ? Math.max(...vals) : Math.min(...vals);
  $('use-note').textContent =
    `Average ${one(avg)} ${units.label} (dashed). Best tank ${one(best)}, worst ${one(worst)}.`;
}

function drawSpend(s) {
  const now = new Date();
  const keys = Array.from({ length: 12 }, (_, i) =>
    dayKey(new Date(now.getFullYear(), now.getMonth() - 11 + i, 15)).slice(0, 7),
  );
  const sums = keys.map((k) =>
    s.list.filter((f) => f.d.startsWith(k)).reduce((t, f) => t + f.cost, 0),
  );
  const top = Math.max(1, ...sums);
  const w = 400 / 12;
  $('spend-chart').replaceChildren(
    ...sums.map((v, i) =>
      svg('rect', {
        x: i * w + 3,
        y: 148 - (v / top) * 140,
        width: w - 6,
        height: (v / top) * 140,
        class: i === 11 ? 'now' : 'month',
      }),
    ),
  );
  const month = (k) =>
    new Date(`${k}-15T12:00:00`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
  $('spend-chart').setAttribute(
    'aria-label',
    `Fuel spending in each of the last 12 months, up to ${whole.format(top)}`,
  );
  $('s0').textContent = month(keys[0]);
  $('s1').textContent = month(keys[11]);
  const total = sums.reduce((t, v) => t + v, 0);
  const active = sums.filter((v) => v > 0).length;
  $('spend-note').textContent =
    `${whole.format(total)} in the last 12 months${active ? `, ${whole.format(total / active)} in a month with fill-ups` : ''}.`;
}

function drawAll() {
  $('h-dist').textContent = `Distance (${units.dist})`;
  $('h-avg').textContent = units.label;
  $('h-per').textContent = `Per ${units.dist}`;
  $('all-rows').replaceChildren(
    ...cars.map((c) => {
      const s = stats(c.id);
      const tr = el('tr', undefined, c.id === car ? 'on' : '');
      tr.append(
        el('td', c.name),
        el('td', Math.round(s.dist).toLocaleString('en')),
        el('td', whole.format(s.allCost)),
        el('td', s.avg === null ? '—' : one(s.avg)),
        el('td', s.perDist === null ? '—' : money.format(s.perDist)),
        el('td', String(s.list.length)),
      );
      return tr;
    }),
  );
  $('remove-car').hidden = cars.length < 2;
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['log', 'use', 'spend', 'all']) $(`panel-${t}`).hidden = t !== tab;
  $('car').replaceChildren(
    ...cars.map((c) => {
      const o = el('option', c.name);
      o.value = c.id;
      return o;
    }),
  );
  $('car').value = car;
  $('new-car').hidden = cars.length >= 6;
  const s = stats(car);
  const month = dayKey(new Date()).slice(0, 7);
  $('avg').textContent = s.avg === null ? 'Needs 2 full tanks' : `${one(s.avg)} ${units.label}`;
  $('per-label').textContent = `Fuel cost per ${units.dist}`;
  $('per').textContent = s.perDist === null ? '—' : money.format(s.perDist);
  $('month').textContent = whole.format(
    s.list.filter((f) => f.d.startsWith(month)).reduce((t, f) => t + f.cost, 0),
  );
  $('price-label').textContent = `Price per ${units.vol === 'L' ? 'litre' : 'gallon'}`;
  $('price').textContent = s.price === null ? '—' : money.format(s.price);
  $('f-vol').placeholder = units.vol === 'L' ? 'Litres' : 'Gallons';
  if (tab === 'log') drawLog(s);
  if (tab === 'use') drawUse(s);
  if (tab === 'spend') drawSpend(s);
  if (tab === 'all') drawAll();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const odo = num($('f-odo').value);
  const vol = num($('f-vol').value);
  const d = $('f-date').value;
  if (!(vol > 0) || !(odo >= 0) || !DAY.test(d)) return;
  if (fills.some((f) => f.car === car && f.odo === odo)) {
    $('error').textContent = 'There is already a fill-up at that odometer reading.';
    $('error').hidden = false;
    return;
  }
  $('error').hidden = true;
  fills.push({
    id: Date.now().toString(36),
    car,
    d,
    odo,
    vol,
    cost: num($('f-cost').value) || 0,
    full: $('f-full').checked,
  });
  fills = fills.slice(-1200);
  for (const id of ['f-odo', 'f-vol', 'f-cost']) $(id).value = '';
  $('f-full').checked = true;
  dash.storage.set('fills', fills).catch(fail);
  update();
});
$('new-car').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = String($('car-name').value).trim().slice(0, 30);
  if (!name || cars.length >= 6) return;
  const c = { id: Date.now().toString(36), name };
  cars.push(c);
  car = c.id;
  $('car-name').value = '';
  dash.storage.set('cars', cars).catch(fail);
  saveView();
  update();
});
$('car').addEventListener('change', () => {
  car = $('car').value;
  saveView();
  update();
});
$('remove-car').addEventListener('click', () => {
  const btn = $('remove-car');
  if (btn.dataset.sure !== 'yes') {
    btn.dataset.sure = 'yes';
    btn.textContent = `Press again to remove ${cars.find((c) => c.id === car)?.name ?? 'it'}`;
    return;
  }
  btn.dataset.sure = '';
  btn.textContent = 'Remove this vehicle and its log';
  cars = cars.filter((c) => c.id !== car);
  fills = fills.filter((f) => f.car !== car);
  car = cars[0].id;
  dash.storage.set('cars', cars).catch(fail);
  dash.storage.set('fills', fills).catch(fail);
  saveView();
  update();
});
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'log';
    saveView();
    update();
  });

function applyProps(props) {
  units = UNITS[String(props.units)] ?? UNITS['km and litres'];
  const currency = String(props.currency);
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency });
    whole = new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' });
    whole = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
    });
  }
  update();
}
$('f-date').value = dayKey(new Date());
dash.onProps(applyProps);
applyProps(dash.props);
