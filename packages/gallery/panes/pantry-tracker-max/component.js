// Fridge, freezer and cupboard stock kept in dash.storage: amounts, use-by dates and a low level
// per item, a to-buy list built from what is low, and eight weeks of used versus thrown away.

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
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const PLACES = ['Fridge', 'Freezer', 'Cupboard'];
const MAX = 120;
const WEEKS = 8;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const day = (v) => (typeof v === 'string' && DATE.test(v) ? v.slice(0, 10) : '');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});

function cleanStock(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => isObj(x) && str(x.name, 40) !== '')
    .map((x, i) => ({
      id: Number.isFinite(x.id) ? x.id : i + 1,
      name: str(x.name, 40),
      where: PLACES.includes(x.where) ? x.where : 'Cupboard',
      qty: int(x.qty, 0, 999, 1),
      unit: str(x.unit, 12),
      low: int(x.low, 0, 99, 0),
      date: day(x.date),
    }))
    .slice(0, MAX);
}

// History entries: { d: day, n: food name, k: 'used' | 'bin' }, kept for eight weeks.
function cleanLog(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e) => isObj(e) && day(e.d) !== '' && str(e.n, 40) !== '')
    .map((e) => ({ d: day(e.d), n: str(e.n, 40), k: e.k === 'bin' ? 'bin' : 'used' }))
    .slice(-600);
}

const soonOf = (props) => {
  const n = Math.round(Number(props.soonDays));
  return n >= 1 && n <= 30 ? n : 3;
};

let soon = soonOf(dash.props);
let stock = [];
let log = [];
try {
  stock = cleanStock(await dash.storage.get('stock'));
  log = cleanLog(await dash.storage.get('log'));
} catch (err) {
  dash.log('could not read stock:', err.code ?? err);
}
let view = 'All';
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -WEEKS * 7));
    log = log.filter((e) => e.d >= oldest).slice(-600);
    Promise.all([dash.storage.set('stock', stock), dash.storage.set('log', log)]).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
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

const left = (x) => (x.date ? between(today(), parseDay(x.date)) : Infinity);
const amount = (x, n = x.qty) => (x.unit ? `${n} ${x.unit}` : `${n} left`);
const isLow = (x) => x.qty === 0 || x.qty <= x.low;
const toGet = (x) => Math.max(1, x.low + 1 - x.qty);

function dateText(x) {
  const n = left(x);
  if (n === Infinity) return '';
  if (n < 0) return `past date by ${plural(-n, 'day')}`;
  if (n === 0) return 'use today';
  if (n === 1) return 'use by tomorrow';
  if (n <= 14) return `use in ${n} days`;
  return `use by ${fmtDay.format(parseDay(x.date))}`;
}

// One taken away: eaten (used) or thrown away (bin). Both are logged for the history chart.
function take(x, k) {
  if (x.qty === 0) return;
  x.qty -= 1;
  log.push({ d: dayKey(today()), n: x.name, k });
  save();
}

function row(x) {
  const n = left(x);
  const li = el('li', x.qty === 0 ? 'out' : n < 0 ? 'past' : n <= soon ? 'soon' : '');
  const pick = btn(x.name, 'pick', () => pickItem(x.id), `Edit ${x.name}`);
  pick.setAttribute('aria-current', String(x.id === editing));
  const parts = [
    view === 'All' ? x.where : '',
    x.qty === 0 ? 'used up' : amount(x),
    dateText(x),
    isLow(x) && x.qty > 0 ? 'low' : '',
  ].filter(Boolean);
  const keep = (id) => {
    render();
    $(id)?.focus();
  };
  const minus = btn(
    '−',
    'step',
    () => {
      take(x, 'used');
      keep(`m${x.id}`);
    },
    `Used one ${x.name}`,
  );
  minus.id = `m${x.id}`;
  minus.disabled = x.qty === 0;
  const plus = btn(
    '+',
    'step',
    () => {
      x.qty = Math.min(999, x.qty + 1);
      save();
      keep(`p${x.id}`);
    },
    `Bought one ${x.name}`,
  );
  plus.id = `p${x.id}`;
  const bin = btn(
    'Bin',
    'bin',
    () => {
      take(x, 'bin');
      keep(`b${x.id}`);
    },
    `Threw one ${x.name} away`,
  );
  bin.id = `b${x.id}`;
  bin.disabled = x.qty === 0;
  const tools = el('span', 'tools');
  tools.append(minus, plus, bin);
  li.append(pick, tools, el('span', 'sub', parts.join(' · ')));
  return li;
}

function renderStock() {
  const list = stock
    .filter((x) => view === 'All' || x.where === view)
    .sort((a, b) => left(a) - left(b) || a.name.localeCompare(b.name));
  if (list.length === 0)
    return [
      el(
        'p',
        'note',
        view === 'All'
          ? 'No food yet. Add some with the form.'
          : `Nothing in the ${view.toLowerCase()}.`,
      ),
    ];
  const groups = [
    { title: 'Past date', list: list.filter((x) => x.qty > 0 && left(x) < 0) },
    { title: 'Use soon', list: list.filter((x) => x.qty > 0 && left(x) >= 0 && left(x) <= soon) },
    { title: 'In stock', list: list.filter((x) => x.qty > 0 && left(x) > soon) },
    { title: 'Used up', list: list.filter((x) => x.qty === 0) },
  ];
  const nodes = [];
  for (const g of groups) {
    if (g.list.length === 0) continue;
    nodes.push(el('h3', '', `${g.title} · ${g.list.length}`));
    const ul = el('ul');
    ul.append(...g.list.map(row));
    nodes.push(ul);
  }
  return nodes;
}

function buyText(list) {
  return list.map((x) => `- ${x.name}: ${x.unit ? `${toGet(x)} ${x.unit}` : toGet(x)}`).join('\n');
}

function renderBuy() {
  const list = stock
    .filter(isLow)
    .sort((a, b) => a.where.localeCompare(b.where) || a.name.localeCompare(b.name));
  if (list.length === 0)
    return [el('p', 'note', 'Nothing is low. Set a Low at level on items you always want in.')];
  const nodes = [];
  for (const place of PLACES) {
    const here = list.filter((x) => x.where === place);
    if (here.length === 0) continue;
    nodes.push(el('h3', '', place));
    const ul = el('ul');
    for (const x of here) {
      const li = el('li', x.qty === 0 ? 'out' : '');
      li.append(
        btn(x.name, 'pick', () => pickItem(x.id), `Edit ${x.name}`),
        btn(
          'Bought',
          'bought',
          () => {
            x.qty = Math.min(999, x.qty + toGet(x));
            save();
            render();
          },
          `Bought ${toGet(x)} ${x.name}`,
        ),
        el(
          'span',
          'sub',
          `get ${x.unit ? `${toGet(x)} ${x.unit}` : toGet(x)} · ${x.qty === 0 ? 'used up' : `${amount(x)}, low at ${x.low}`}`,
        ),
      );
      ul.append(li);
    }
    nodes.push(ul);
  }
  const text = `To buy\n${buyText(list)}\n`;
  const bar = el('div', 'row out-row');
  const copy = btn('Copy as text', 'go', async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Copy blocked, use Save';
    }
    setTimeout(() => {
      copy.textContent = 'Copy as text';
    }, 2000);
  });
  const file = /** @type {HTMLAnchorElement} */ (el('a', 'link', 'Save as file'));
  file.href = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
  file.download = `to-buy-${dayKey(today())}.txt`;
  bar.append(copy, file);
  nodes.push(bar);
  return nodes;
}

function chart() {
  const now = today();
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const from = dayKey(addDays(monday, (i - WEEKS + 1) * 7));
    const to = dayKey(addDays(monday, (i - WEEKS + 2) * 7));
    const inWeek = log.filter((e) => e.d >= from && e.d < to);
    return {
      from,
      used: inWeek.filter((e) => e.k === 'used').length,
      bin: inWeek.filter((e) => e.k === 'bin').length,
    };
  });
  const top = Math.max(1, ...weeks.map((w) => w.used + w.bin));
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('viewBox', `0 0 ${WEEKS * 30} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const used = weeks.reduce((s, w) => s + w.used, 0);
  const bin = weeks.reduce((s, w) => s + w.bin, 0);
  svg.setAttribute('aria-label', `Last ${WEEKS} weeks: ${used} used, ${bin} thrown away`);
  weeks.forEach((w, i) => {
    const hu = (w.used / top) * 86;
    const hb = (w.bin / top) * 86;
    const bar = (y, h, cls) => {
      const r = document.createElementNS(SVG, 'rect');
      r.setAttribute('x', String(i * 30 + 5));
      r.setAttribute('y', String(y));
      r.setAttribute('width', '20');
      r.setAttribute('height', String(Math.max(h, 0)));
      r.setAttribute('class', cls);
      const t = document.createElementNS(SVG, 'title');
      t.textContent = `Week of ${fmtDay.format(parseDay(w.from))}: ${w.used} used, ${w.bin} thrown away`;
      r.append(t);
      svg.append(r);
    };
    bar(98 - hu, hu, 'used');
    bar(98 - hu - hb, hb, 'binned');
  });
  const base = document.createElementNS(SVG, 'line');
  base.setAttribute('x1', '0');
  base.setAttribute('x2', String(WEEKS * 30));
  base.setAttribute('y1', '98.5');
  base.setAttribute('y2', '98.5');
  svg.append(base);
  return { svg, used, bin };
}

function renderLog() {
  const { svg, used, bin } = chart();
  const share = used + bin > 0 ? Math.round((bin / (used + bin)) * 100) : 0;
  const nodes = [
    el('h3', '', `Last ${WEEKS} weeks · ${used} used · ${bin} thrown away · ${share}% wasted`),
    svg,
  ];
  const legend = el('p', 'legend');
  legend.append(el('span', 'key used'), ' Used ', el('span', 'key binned'), ' Thrown away');
  nodes.push(legend);
  const counts = new Map();
  for (const e of log) if (e.k === 'bin') counts.set(e.n, (counts.get(e.n) ?? 0) + 1);
  const worst = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (worst.length > 0)
    nodes.push(
      el('p', 'note tight', `Thrown away most: ${worst.map(([n, c]) => `${n} (${c})`).join(', ')}`),
    );
  let current = '';
  let ul = el('ul', 'log');
  for (const e of [...log].reverse().slice(0, 60)) {
    if (e.d !== current) {
      current = e.d;
      const ago = between(parseDay(e.d), today());
      nodes.push(
        el('h3', '', ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : fmtLong.format(parseDay(e.d))),
      );
      ul = el('ul', 'log');
      nodes.push(ul);
    }
    const li = el('li', e.k === 'bin' ? 'past' : '');
    li.append(el('span', 'pick', e.n), el('span', 'sub', e.k === 'bin' ? 'thrown away' : 'used'));
    ul.append(li);
  }
  if (log.length === 0) nodes.push(el('p', 'note', 'Nothing used or thrown away yet.'));
  return nodes;
}

function pickItem(id) {
  editing = id;
  fill(stock.find((x) => x.id === id));
  render();
  $('name').focus();
}

function fill(x) {
  $('name').value = x?.name ?? '';
  $('where').value = x?.where ?? (PLACES.includes(view) ? view : 'Fridge');
  $('date').value = x?.date ?? '';
  $('qty').value = String(x?.qty ?? 1);
  $('unit').value = x?.unit ?? '';
  $('low').value = String(x?.low ?? 0);
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const past = stock.filter((x) => x.qty > 0 && left(x) < 0).length;
  const near = stock.filter((x) => x.qty > 0 && left(x) >= 0 && left(x) <= soon).length;
  const low = stock.filter(isLow).length;
  $('status').textContent =
    [past ? `${past} past date` : '', near ? `${near} use soon` : '', low ? `${low} to buy` : '']
      .filter(Boolean)
      .join(' · ') || plural(stock.length, 'item');
  $('main').replaceChildren(
    ...(view === 'buy' ? renderBuy() : view === 'log' ? renderLog() : renderStock()),
  );
  const x = stock.find((y) => y.id === editing);
  if (!x) editing = 0;
  $('ftitle').textContent = x ? `Edit ${x.name}` : 'Add food';
  $('submit').textContent = x ? 'Save' : 'Add';
  $('cancel').hidden = !x;
  $('del').hidden = !x;
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'All';
    if (editing === 0) fill(undefined);
    render();
  });

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const qty = Math.round(Number($('qty').value));
  const low = Math.round(Number($('low').value));
  if (name === '' || !(qty >= 0 && qty <= 999) || !(low >= 0 && low <= 99)) return;
  const fields = {
    name,
    where: PLACES.includes($('where').value) ? String($('where').value) : 'Cupboard',
    qty,
    unit: str($('unit').value, 12),
    low,
    date: day(String($('date').value)),
  };
  const x = stock.find((y) => y.id === editing);
  if (x) Object.assign(x, fields);
  else if (stock.length < MAX)
    stock.push({ id: Math.max(0, ...stock.map((y) => y.id)) + 1, ...fields });
  save();
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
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
  stock = stock.filter((y) => y.id !== editing);
  editing = 0;
  fill(undefined);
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

dash.onProps((props) => {
  soon = soonOf(props);
  render();
});
fill(undefined);
render();
atMidnight();
