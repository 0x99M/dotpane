// A service book for up to five cars, kept in dash.storage: a schedule of services by distance
// and months, odometer readings, every service logged with its cost, and a year of spending.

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
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CARS = 5;
const SERVICES = 20;
const READS = 60;
const LOG = 300;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null);
const isDay = (v) => typeof v === 'string' && DATE.test(v);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addMonths = (d, n) => {
  const out = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  return new Date(out.getFullYear(), out.getMonth(), Math.min(d.getDate(), last));
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const num = new Intl.NumberFormat('en-GB');
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'narrow' });
const fmtMonthLong = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' });

const STARTER = [
  { name: 'Oil and filter', km: 15000, months: 12 },
  { name: 'Tyre rotation', km: 10000, months: 0 },
  { name: 'Air filter', km: 30000, months: 24 },
  { name: 'Brake fluid', km: 0, months: 24 },
  { name: 'Inspection', km: 0, months: 12 },
];

function newCar(id, name) {
  return {
    id,
    name,
    reads: [],
    services: STARTER.map((s, i) => ({ id: i + 1, ...s })),
    log: [],
  };
}

function cleanCar(c, i) {
  const services = (Array.isArray(c.services) ? c.services : [])
    .filter((s) => isObj(s) && str(s.name, 40) !== '')
    .map((s, k) => ({
      id: Number.isInteger(s.id) ? s.id : k + 1,
      name: str(s.name, 40),
      km: int(s.km, 0, 500000) ?? 0,
      months: int(s.months, 0, 120) ?? 0,
    }))
    .slice(0, SERVICES);
  const reads = (Array.isArray(c.reads) ? c.reads : [])
    .filter((r) => isObj(r) && isDay(r.d) && int(r.km, 0, 9999999) !== null)
    .map((r) => ({ d: r.d, km: Math.round(r.km) }))
    .sort((a, b) => a.d.localeCompare(b.d) || a.km - b.km)
    .slice(-READS);
  const log = (Array.isArray(c.log) ? c.log : [])
    .filter((e) => isObj(e) && isDay(e.d) && str(e.what, 40) !== '')
    .map((e, k) => ({
      id: Number.isInteger(e.id) ? e.id : k + 1,
      d: e.d,
      what: str(e.what, 40),
      km: int(e.km, 0, 9999999),
      cost: Number.isFinite(e.cost) && e.cost >= 0 && e.cost <= 1000000 ? e.cost : null,
      note: str(e.note, 80),
    }))
    .sort((a, b) => a.d.localeCompare(b.d))
    .slice(-LOG);
  return {
    id: Number.isInteger(c.id) ? c.id : i + 1,
    name: str(c.name, 30) || `Car ${i + 1}`,
    reads,
    services,
    log,
  };
}

function clean(value) {
  if (!isObj(value) || !Array.isArray(value.cars)) return { sel: 1, cars: [newCar(1, 'My car')] };
  const cars = value.cars.filter(isObj).map(cleanCar).slice(0, CARS);
  if (cars.length === 0) cars.push(newCar(1, 'My car'));
  const sel = cars.some((c) => c.id === value.sel) ? value.sel : cars[0].id;
  return { sel, cars };
}

let props = dash.props;
let state = clean(undefined);
try {
  state = clean(await dash.storage.get('garage'));
} catch (err) {
  dash.log('could not read the service book:', err.code ?? err);
}
let view = 'due';
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('garage', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const unit = () => (props.unit === 'miles' ? 'mi' : 'km');
function money(v) {
  const currency = typeof props.currency === 'string' ? props.currency : 'EUR';
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: v % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(v);
  } catch {
    return v.toFixed(2);
  }
}
const car = () => state.cars.find((c) => c.id === state.sel) ?? state.cars[0];
const odo = (c) => (c.reads.length > 0 ? Math.max(...c.reads.map((r) => r.km)) : null);

// Distance a day over the last year of readings, or null with too little to go on.
function perDay(c) {
  const from = dayKey(addDays(today(), -365));
  const recent = c.reads.filter((r) => r.d >= from);
  if (recent.length < 2) return null;
  const days = between(parseDay(recent[0].d), parseDay(recent[recent.length - 1].d));
  const dist = recent[recent.length - 1].km - recent[0].km;
  return days >= 14 && dist > 0 ? dist / days : null;
}

function lastDone(c, s) {
  for (let i = c.log.length - 1; i >= 0; i -= 1) if (same(c.log[i].what, s.name)) return c.log[i];
  return null;
}

function status(c, s) {
  const last = lastDone(c, s);
  const now = odo(c);
  const kmLeft = s.km > 0 && last && last.km !== null && now !== null ? last.km + s.km - now : null;
  const dateDue = s.months > 0 && last ? addMonths(parseDay(last.d), s.months) : null;
  const daysLeft = dateDue ? between(today(), dateDue) : null;
  const rate = perDay(c);
  const kmDays = kmLeft !== null && rate !== null ? Math.round(kmLeft / rate) : null;
  const options = [daysLeft, kmDays].filter((v) => v !== null);
  const dueIn = options.length > 0 ? Math.min(...options) : null;
  const used = [];
  if (kmLeft !== null) used.push(1 - kmLeft / s.km);
  if (daysLeft !== null) used.push(1 - daysLeft / (s.months * 30.4));
  const share = used.length > 0 ? Math.max(...used) : null;
  const late = (kmLeft !== null && kmLeft < 0) || (daysLeft !== null && daysLeft < 0);
  const soon = !late && ((dueIn !== null && dueIn <= 30) || (share !== null && share >= 0.9));
  return { last, kmLeft, daysLeft, dueIn, share, late, soon };
}

function counts(c) {
  let late = 0;
  let soon = 0;
  for (const s of c.services) {
    const st = status(c, s);
    if (st.late) late += 1;
    else if (st.soon) soon += 1;
  }
  return { late, soon };
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['name', 'cost'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
// Two clicks to delete: the first arms the button for three seconds.
function armed(b, text) {
  if (b.dataset.armed === '1') return true;
  b.dataset.armed = '1';
  b.textContent = 'Sure?';
  setTimeout(() => {
    b.dataset.armed = '';
    b.textContent = text;
  }, 3000);
  return false;
}
const span = (n) => {
  const a = Math.abs(n);
  return a >= 60 ? `${Math.round(a / 30.4)} mo` : `${a} day${a === 1 ? '' : 's'}`;
};

function startLog(name, focus = true) {
  const c = car();
  $('what').value = name;
  $('when').value = dayKey(today());
  const now = odo(c);
  $('at').value = now === null ? '' : String(now);
  $('cost').value = '';
  $('note').value = '';
  if (focus) $('cost').focus();
}

function renderDue() {
  const c = car();
  const rows = c.services
    .map((s) => ({ s, st: status(c, s) }))
    .sort((a, b) => (b.st.share ?? -1) - (a.st.share ?? -1) || a.s.name.localeCompare(b.s.name));
  const ul = el('ul', 'due');
  for (const { s, st } of rows) {
    const li = el('li', st.late ? 'late' : st.soon ? 'soon' : '');
    const every = [
      s.km > 0 ? `${num.format(s.km)} ${unit()}` : '',
      s.months > 0 ? `${s.months} mo` : '',
    ]
      .filter(Boolean)
      .join(' or ');
    const name = el('span', 'name', s.name);
    name.title = every ? `Every ${every}` : 'No interval';
    const bar = el('span', 'bar');
    const fill = el('span', 'fill');
    const pct = st.share === null ? 0 : Math.max(0, Math.min(1, st.share));
    fill.style.width = `${Math.round(pct * 100)}%`;
    bar.append(fill);
    bar.setAttribute('role', 'img');
    bar.setAttribute(
      'aria-label',
      st.share === null
        ? 'No record yet'
        : `${Math.round(Math.max(0, st.share) * 100)}% of the interval used`,
    );
    const parts = [];
    if (!st.last) parts.push('No record yet · log the next one');
    else {
      if (st.kmLeft !== null)
        parts.push(
          st.kmLeft < 0
            ? `${num.format(-st.kmLeft)} ${unit()} over`
            : `${num.format(st.kmLeft)} ${unit()} left`,
        );
      if (st.daysLeft !== null)
        parts.push(st.daysLeft < 0 ? `${span(st.daysLeft)} late` : `${span(st.daysLeft)} left`);
      if (st.dueIn !== null && st.dueIn >= 0)
        parts.push(`about ${fmtDate.format(addDays(today(), st.dueIn))}`);
      if (st.kmLeft === null && s.km > 0 && odo(c) === null) parts.push('save a reading');
    }
    li.append(
      name,
      bar,
      btn('Log', 'log', () => startLog(s.name), `Log ${s.name}`),
      el('span', 'sub', parts.join(' · ')),
    );
    ul.append(li);
  }
  const nodes = [ul];
  if (rows.length === 0)
    nodes.push(el('p', 'note', 'No services in the schedule. Add one under Schedule.'));
  const rate = perDay(c);
  nodes.push(
    el(
      'p',
      'note',
      rate === null
        ? 'Save a reading every few weeks and the pane guesses due dates from your driving.'
        : `You drive about ${num.format(Math.round(rate * 30.4))} ${unit()} a month.`,
    ),
  );
  for (const other of state.cars) {
    if (other.id === c.id) continue;
    const n = counts(other);
    if (n.late + n.soon > 0)
      nodes.push(el('p', 'note other', `${other.name}: ${n.late} overdue, ${n.soon} due soon.`));
  }
  return nodes;
}

function csvText(c) {
  const rows = [['date', 'car', 'service', 'reading', 'unit', 'cost', 'currency', 'note']];
  for (const e of c.log)
    rows.push([
      e.d,
      c.name,
      e.what,
      e.km === null ? '' : String(e.km),
      unit(),
      e.cost === null ? '' : e.cost.toFixed(2),
      String(props.currency ?? ''),
      e.note,
    ]);
  return rows
    .map((r) => r.map((v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(','))
    .join('\n');
}

function renderBook() {
  const c = car();
  const nodes = [];
  const top = el('div', 'line');
  const a = document.createElement('a');
  a.className = 'csv';
  a.textContent = 'Export CSV';
  a.download = `${c.name.replaceAll(/[^\w-]+/gu, '-').toLowerCase() || 'car'}-service-book.csv`;
  a.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csvText(c))}`;
  top.append(el('span', 'note', `${c.log.length} services logged`), a);
  nodes.push(top);
  const ul = el('ul', 'book');
  for (const e of [...c.log].reverse()) {
    const li = el('li');
    const right = [e.cost === null ? '' : money(e.cost)].join('');
    const x = btn(
      '×',
      'undo',
      () => {
        if (!armed(x, '×')) return;
        c.log = c.log.filter((y) => y.id !== e.id);
        save();
        render();
      },
      `Remove ${e.what} on ${e.d}`,
    );
    li.append(
      el('span', 'name', e.what),
      el('span', 'cost', right),
      x,
      el(
        'span',
        'sub',
        [
          fmtDate.format(parseDay(e.d)),
          e.km === null ? '' : `${num.format(e.km)} ${unit()}`,
          e.note,
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    ul.append(li);
  }
  nodes.push(ul);
  if (c.log.length === 0)
    nodes.push(el('p', 'note', 'Nothing logged yet. Use the form to log a service.'));
  return nodes;
}

function renderCosts() {
  const c = car();
  const now = today();
  const months = Array.from(
    { length: 12 },
    (_, i) => new Date(now.getFullYear(), now.getMonth() - 11 + i, 1),
  );
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const sums = new Map(months.map((m) => [keyOf(m), 0]));
  const byKind = new Map();
  const from = dayKey(months[0]);
  for (const e of c.log) {
    if (e.cost === null || e.d < from) continue;
    const k = e.d.slice(0, 7);
    sums.set(k, (sums.get(k) ?? 0) + e.cost);
    byKind.set(e.what, (byKind.get(e.what) ?? 0) + e.cost);
  }
  const values = months.map((m) => sums.get(keyOf(m)) ?? 0);
  const total = values.reduce((a, b) => a + b, 0);
  const top = Math.max(...values, 1);

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('viewBox', '0 0 240 90');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Spending by month over the last 12 months, ${money(total)} in all`,
  );
  values.forEach((v, i) => {
    const h = Math.round((v / top) * 66);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * 20 + 3));
    r.setAttribute('y', String(72 - Math.max(h, 1)));
    r.setAttribute('width', '14');
    r.setAttribute('height', String(Math.max(h, 1)));
    r.setAttribute('class', i === 11 ? 'now' : v > 0 ? 'on' : '');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${fmtMonthLong.format(months[i])}: ${money(v)}`;
    r.append(t);
    const l = document.createElementNS(SVG, 'text');
    l.setAttribute('x', String(i * 20 + 10));
    l.setAttribute('y', '86');
    l.textContent = fmtMonth.format(months[i]);
    svg.append(r, l);
  });

  const reads = c.reads.filter((r) => r.d >= from);
  const dist = reads.length >= 2 ? reads[reads.length - 1].km - reads[0].km : 0;
  const stats = el('dl', 'stats');
  const stat = (k, v) => stats.append(el('dt', '', k), el('dd', '', v));
  stat('12 months', money(total));
  stat('A month', money(total / 12));
  stat(`Per 100 ${unit()}`, dist > 0 ? money((total / dist) * 100) : '—');
  stat('Driven', dist > 0 ? `${num.format(dist)} ${unit()}` : '—');

  const kinds = [...byKind.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const ul = el('ul', 'kinds');
  for (const [what, v] of kinds) {
    const li = el('li');
    const bar = el('span', 'bar');
    const fill = el('span', 'fill');
    fill.style.width = `${total > 0 ? Math.round((v / total) * 100) : 0}%`;
    bar.append(fill);
    li.append(el('span', 'name', what), el('span', 'cost', money(v)), bar);
    ul.append(li);
  }
  const nodes = [svg, stats];
  if (kinds.length > 0) nodes.push(el('h3', '', 'By service'), ul);
  else nodes.push(el('p', 'note', 'No costs in the last 12 months.'));
  return nodes;
}

function renderSide() {
  const c = car();
  if (document.activeElement !== $('odo')) {
    const now = odo(c);
    $('odo').value = now === null ? '' : String(now);
  }
  $('services').replaceChildren(
    ...c.services.map((s) => {
      const o = document.createElement('option');
      o.value = s.name;
      return o;
    }),
  );
  $('sched').replaceChildren(
    ...c.services.map((s) => {
      const li = el('li');
      const every = [
        s.km > 0 ? `${num.format(s.km)} ${unit()}` : '',
        s.months > 0 ? `${s.months} mo` : '',
      ]
        .filter(Boolean)
        .join(' or ');
      const x = btn(
        '×',
        'undo',
        () => {
          if (!armed(x, '×')) return;
          c.services = c.services.filter((y) => y.id !== s.id);
          save();
          render();
        },
        `Remove ${s.name} from the schedule`,
      );
      li.append(el('span', 'name', s.name), x, el('span', 'sub', every || 'no interval'));
      return li;
    }),
  );
  if (document.activeElement !== $('cname')) $('cname').value = c.name;
  $('addcar').disabled = state.cars.length >= CARS;
  $('delcar').disabled = state.cars.length <= 1;
  for (const u of document.querySelectorAll('.unit')) u.textContent = unit();
}

function render() {
  const c = car();
  $('carsel').replaceChildren(
    ...state.cars.map((x) => {
      const o = document.createElement('option');
      const n = counts(x);
      o.value = String(x.id);
      o.textContent = n.late > 0 ? `${x.name} (${n.late} overdue)` : x.name;
      o.selected = x.id === c.id;
      return o;
    }),
  );
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const now = odo(c);
  const n = counts(c);
  $('sum').textContent = [
    now === null ? 'no reading' : `${num.format(now)} ${unit()}`,
    n.late > 0 ? `${n.late} overdue` : n.soon > 0 ? `${n.soon} due soon` : 'all fine',
  ].join(' · ');
  $('main').replaceChildren(
    ...(view === 'book' ? renderBook() : view === 'costs' ? renderCosts() : renderDue()),
  );
  renderSide();
}

function addRead(c, d, km) {
  c.reads = [...c.reads.filter((r) => !(r.d === d && r.km === km)), { d, km }]
    .sort((a, b) => a.d.localeCompare(b.d) || a.km - b.km)
    .slice(-READS);
}

$('carsel').addEventListener('change', () => {
  state.sel = Number($('carsel').value);
  save();
  startLog('', false);
  render();
});
for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'due';
    render();
  });

$('odoform').addEventListener('submit', (e) => {
  e.preventDefault();
  const km = int(Number($('odo').value), 0, 9999999);
  if (km === null) return;
  addRead(car(), dayKey(today()), km);
  save();
  $('odo').blur();
  render();
});

$('logform').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = car();
  const what = str($('what').value, 40);
  const d = String($('when').value);
  if (what === '' || !isDay(d)) return;
  const km = $('at').value === '' ? null : int(Number($('at').value), 0, 9999999);
  const costRaw = $('cost').value === '' ? null : Number($('cost').value);
  const cost = costRaw !== null && Number.isFinite(costRaw) && costRaw >= 0 ? costRaw : null;
  const id = Math.max(0, ...c.log.map((x) => x.id)) + 1;
  c.log = [...c.log, { id, d, what, km, cost, note: str($('note').value, 80) }]
    .sort((a, b) => a.d.localeCompare(b.d))
    .slice(-LOG);
  if (km !== null) addRead(c, d, km);
  save();
  startLog('', false);
  $('what').focus();
  render();
});

$('schedform').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = car();
  const name = str($('sname').value, 40);
  if (name === '' || c.services.length >= SERVICES) return;
  const km = int(Number($('skm').value || 0), 0, 500000) ?? 0;
  const months = int(Number($('smo').value || 0), 0, 120) ?? 0;
  const id = Math.max(0, ...c.services.map((s) => s.id)) + 1;
  c.services.push({ id, name, km, months });
  $('sname').value = '';
  $('skm').value = '';
  save();
  render();
});

$('carform').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('cname').value, 30);
  if (name === '') return;
  car().name = name;
  $('cname').blur();
  save();
  render();
});
$('addcar').addEventListener('click', () => {
  if (state.cars.length >= CARS) return;
  const id = Math.max(0, ...state.cars.map((c) => c.id)) + 1;
  state.cars.push(newCar(id, `Car ${state.cars.length + 1}`));
  state.sel = id;
  save();
  render();
  $('cname').focus();
});
$('delcar').addEventListener('click', () => {
  const b = $('delcar');
  if (state.cars.length <= 1 || !armed(b, 'Delete car')) return;
  b.dataset.armed = '';
  b.textContent = 'Delete car';
  state.cars = state.cars.filter((c) => c.id !== state.sel);
  state.sel = state.cars[0].id;
  save();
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

dash.onProps((p) => {
  props = p;
  render();
});
startLog('', false);
render();
atMidnight();
