// A warranty file kept in dash.storage: each thing with its warranty and extended cover, papers
// (shop, order, serial, receipt, support) and dated claim notes; alerts, a list and a timeline.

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
const MAX = 120;
const NOTES = 30;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDay = (v) => typeof v === 'string' && DATE.test(v);
const months = (v, lo, d) => (Number.isInteger(v) && v >= lo && v <= 240 ? v : d);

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
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' });

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((w) => isObj(w) && str(w.name, 50) !== '' && isDay(w.bought))
    .map((w, i) => ({
      id: Number.isInteger(w.id) ? w.id : i + 1,
      name: str(w.name, 50),
      bought: w.bought,
      months: months(w.months, 1, 24),
      ext: months(w.ext, 0, 0),
      price: Number.isFinite(w.price) && w.price >= 0 && w.price <= 10000000 ? w.price : null,
      store: str(w.store, 40),
      order: str(w.order, 40),
      serial: str(w.serial, 40),
      receipt: str(w.receipt, 60),
      support: str(w.support, 80),
      notes: (Array.isArray(w.notes) ? w.notes : [])
        .filter((n) => isObj(n) && isDay(n.d) && str(n.text, 160) !== '')
        .map((n) => ({ d: n.d, text: str(n.text, 160) }))
        .slice(-NOTES),
    }))
    .slice(0, MAX);
}

let props = dash.props;
let list = [];
try {
  list = clean(await dash.storage.get('warranty-file'));
} catch (err) {
  dash.log('could not read the warranty file:', err.code ?? err);
}
let view = 'alerts';
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('warranty-file', list).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const alertDays = () => {
  const n = Number(props.alertDays);
  return Number.isInteger(n) && n > 0 ? n : 60;
};
function money(v) {
  const currency = typeof props.currency === 'string' ? props.currency : 'EUR';
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(v);
  } catch {
    return v.toFixed(2);
  }
}
const makerEnd = (w) => addMonths(parseDay(w.bought), w.months);
const endOf = (w) => addMonths(parseDay(w.bought), w.months + w.ext);
const left = (w) => between(today(), endOf(w));

function leftText(n) {
  if (n < 0) return `ended ${-n} day${n === -1 ? '' : 's'} ago`;
  if (n === 0) return 'ends today';
  if (n < 60) return `${n} day${n === 1 ? '' : 's'} left`;
  if (n < 730) return `${Math.round(n / 30.4)} months left`;
  return `${(n / 365.25).toFixed(1)} years left`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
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

function row(w, lead) {
  const n = left(w);
  const li = el('li', n < 0 ? 'gone' : n <= alertDays() ? 'soon' : '');
  const pick = btn(w.name, 'pick', () => pickItem(w.id), `Open ${w.name}`);
  pick.setAttribute('aria-current', String(w.id === editing));
  pick.dataset.dashPrivate = '';
  const ext = w.ext > 0 && today() >= makerEnd(w) && n >= 0 ? 'extended cover' : '';
  li.append(
    pick,
    el('span', 'left', lead ?? leftText(n)),
    el(
      'span',
      'sub',
      [
        `until ${fmtDate.format(endOf(w))}`,
        ext,
        w.store,
        w.price === null ? '' : money(w.price),
        w.notes.length > 0 ? `${w.notes.length} note${w.notes.length === 1 ? '' : 's'}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  li.lastElementChild?.setAttribute('data-dash-private', '');
  return li;
}

function renderAlerts() {
  const days = alertDays();
  const withN = list.map((w) => ({ w, n: left(w) }));
  const groups = [
    {
      title: `Ending in the next ${days} days`,
      items: withN.filter((x) => x.n >= 0 && x.n <= days).sort((a, b) => a.n - b.n),
    },
    {
      title: 'Maker warranty ending, extended cover follows',
      items: withN
        .filter((x) => {
          const m = between(today(), makerEnd(x.w));
          return x.w.ext > 0 && m >= 0 && m <= days;
        })
        .sort((a, b) => makerEnd(a.w).getTime() - makerEnd(b.w).getTime()),
      lead: (w) => `maker's ${leftText(between(today(), makerEnd(w))).replace(' left', '')} left`,
    },
    {
      title: 'Ended in the last 30 days',
      items: withN.filter((x) => x.n < 0 && x.n >= -30).sort((a, b) => b.n - a.n),
    },
    {
      title: 'Maker warranty ended, extended cover running',
      items: withN
        .filter((x) => x.n > days && x.w.ext > 0 && today() >= makerEnd(x.w))
        .sort((a, b) => a.n - b.n),
    },
  ];
  const nodes = [];
  for (const g of groups) {
    if (g.items.length === 0) continue;
    nodes.push(el('h3', '', `${g.title} · ${g.items.length}`));
    const ul = el('ul');
    ul.append(...g.items.map((x) => row(x.w, g.lead?.(x.w))));
    nodes.push(ul);
  }
  if (nodes.length === 0) nodes.push(el('p', 'note', `Nothing ends in the next ${days} days.`));
  const next = withN.filter((x) => x.n > days).sort((a, b) => a.n - b.n)[0];
  if (next)
    nodes.push(
      priv(el('p', 'note', `Next after that: ${next.w.name}, ${fmtDate.format(endOf(next.w))}.`)),
    );
  return nodes;
}

// The All view keeps its search box between redraws, so typing keeps focus.
const tools = el('div', 'tools');
const search = document.createElement('input');
search.type = 'search';
search.placeholder = 'Search';
search.maxLength = 40;
search.setAttribute('aria-label', 'Search warranties');
const filter = document.createElement('select');
filter.setAttribute('aria-label', 'Show');
for (const [v, t] of [
  ['active', 'Active'],
  ['ended', 'Ended'],
  ['all', 'All'],
]) {
  const o = document.createElement('option');
  o.value = v;
  o.textContent = t;
  filter.append(o);
}
const csv = document.createElement('a');
csv.className = 'csv';
csv.textContent = 'CSV';
csv.download = 'warranties.csv';
tools.append(search, filter, csv);
const allList = el('ul');
search.addEventListener('input', () => fillAll());
filter.addEventListener('change', () => fillAll());

const csvCell = (v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
function csvText() {
  const rows = [
    [
      'thing',
      'bought',
      'months',
      'extra_months',
      'ends',
      'price',
      'currency',
      'shop',
      'order',
      'serial',
      'receipt',
      'support',
      'notes',
    ],
  ];
  for (const w of list)
    rows.push([
      w.name,
      w.bought,
      String(w.months),
      String(w.ext),
      dayKey(endOf(w)),
      w.price === null ? '' : w.price.toFixed(2),
      String(props.currency ?? ''),
      w.store,
      w.order,
      w.serial,
      w.receipt,
      w.support,
      w.notes.map((n) => `${n.d}: ${n.text}`).join(' | '),
    ]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

function fillAll() {
  const q = search.value.trim().toLowerCase();
  const show = filter.value;
  const shown = list
    .map((w) => ({ w, n: left(w) }))
    .filter((x) => (show === 'active' ? x.n >= 0 : show === 'ended' ? x.n < 0 : true))
    .filter(
      (x) =>
        !q ||
        `${x.w.name} ${x.w.store} ${x.w.order} ${x.w.serial} ${x.w.receipt}`
          .toLowerCase()
          .includes(q),
    )
    .sort((a, b) => (show === 'ended' ? b.n - a.n : a.n - b.n));
  allList.replaceChildren(...shown.map((x) => row(x.w)));
  if (shown.length === 0) allList.append(el('li', 'note', 'Nothing to show.'));
  csv.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csvText())}`;
}

function renderTimeline() {
  const start = new Date(today().getFullYear(), today().getMonth() - 3, 1);
  const end = addMonths(start, 27);
  const span = between(start, end);
  const rows = list
    .filter((w) => endOf(w) >= start && parseDay(w.bought) <= end)
    .sort((a, b) => endOf(a).getTime() - endOf(b).getTime())
    .slice(0, 18);
  if (rows.length === 0) return [el('p', 'note', 'No cover in the next two years.')];
  const W = 400;
  const L = 110;
  const H = 18;
  const top = 16;
  const x = (d) => L + (Math.max(0, Math.min(span, between(start, d))) / span) * (W - L - 4);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'timeline');
  svg.setAttribute('data-dash-private', '');
  svg.setAttribute('viewBox', `0 0 ${W} ${top + rows.length * H + 4}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Warranty cover over the next two years: ${rows.map((w) => `${w.name} until ${fmtDate.format(endOf(w))}`).join('; ')}`,
  );
  const add = (tag, attrs, text) => {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = text;
    svg.append(n);
    return n;
  };
  for (let m = 0; m <= 27; m += 3) {
    const d = addMonths(start, m);
    add('line', { x1: x(d), x2: x(d), y1: 12, y2: top + rows.length * H, class: 'grid' });
    if (m < 27)
      add(
        'text',
        { x: x(d) + 2, y: 10, class: 'tick' },
        `${fmtMonth.format(d)}${d.getMonth() === 0 ? ` ${d.getFullYear()}` : ''}`,
      );
  }
  rows.forEach((w, i) => {
    const y = top + i * H;
    const n = left(w);
    add(
      'text',
      { x: 0, y: y + 12, class: 'label' },
      w.name.length > 18 ? `${w.name.slice(0, 17)}…` : w.name,
    );
    const x1 = x(parseDay(w.bought));
    const xm = x(makerEnd(w));
    const x2 = x(endOf(w));
    const bar = add('rect', {
      x: x1,
      y: y + 3,
      width: Math.max(1, xm - x1),
      height: 11,
      rx: 2,
      class: n < 0 ? 'bar gone' : n <= alertDays() ? 'bar soon' : 'bar',
    });
    if (w.ext > 0)
      add('rect', {
        x: xm,
        y: y + 3,
        width: Math.max(1, x2 - xm),
        height: 11,
        rx: 2,
        class: 'bar ext',
      });
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${w.name}: ${fmtDate.format(parseDay(w.bought))} to ${fmtDate.format(endOf(w))}`;
    bar.append(t);
  });
  add('line', { x1: x(today()), x2: x(today()), y1: 12, y2: top + rows.length * H, class: 'now' });
  const legend = el(
    'p',
    'note',
    'Dark: maker warranty. Lime: ending soon. Pale: extended cover. Line: today.',
  );
  return [svg, legend];
}

function renderClaims() {
  const w = list.find((x) => x.id === editing);
  $('claims').hidden = !w;
  if (!w) return;
  $('notes').replaceChildren(
    ...[...w.notes].reverse().map((n) => {
      const li = el('li');
      const i = w.notes.indexOf(n);
      li.append(
        el('span', 'when', fmtShort.format(parseDay(n.d))),
        priv(el('span', 'text', n.text)),
        btn(
          '×',
          'undo',
          () => {
            w.notes.splice(i, 1);
            save();
            renderClaims();
          },
          `Remove the note of ${n.d}`,
        ),
      );
      return li;
    }),
  );
  if (w.notes.length === 0) $('notes').append(el('li', 'note', 'No notes yet.'));
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const soon = list.filter((w) => left(w) >= 0 && left(w) <= alertDays()).length;
  const active = list.filter((w) => left(w) >= 0).length;
  $('sum').textContent = `${active} active${soon > 0 ? ` · ${soon} ending soon` : ''}`;
  if (view === 'all') {
    fillAll();
    $('main').replaceChildren(tools, allList);
  } else $('main').replaceChildren(...(view === 'time' ? renderTimeline() : renderAlerts()));
  const w = list.find((x) => x.id === editing);
  if (!w) editing = 0;
  $('ftitle').textContent = w ? w.name : 'Add a warranty';
  $('submit').textContent = w ? 'Save' : 'Add';
  $('cancel').hidden = !w;
  $('del').hidden = !w;
  renderClaims();
}

const FIELDS = [
  'name',
  'bought',
  'months',
  'ext',
  'price',
  'store',
  'order',
  'serial',
  'receipt',
  'support',
];
function fill(w) {
  for (const f of FIELDS) {
    const v = w ? w[f] : undefined;
    $(f).value = v === undefined || v === null ? '' : String(v);
  }
  if (!w) {
    $('bought').value = dayKey(today());
    $('months').value = '24';
    $('ext').value = '0';
  }
}

function pickItem(id) {
  editing = id;
  fill(list.find((w) => w.id === id));
  render();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'alerts';
    render();
  });

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 50);
  const bought = String($('bought').value);
  const m = Math.round(Number($('months').value));
  if (name === '' || !isDay(bought) || !(m >= 1 && m <= 240)) return;
  const priceRaw = $('price').value === '' ? null : Number($('price').value);
  const fields = {
    name,
    bought,
    months: m,
    ext: months(Math.round(Number($('ext').value || 0)), 0, 0),
    price: priceRaw !== null && Number.isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : null,
    store: str($('store').value, 40),
    order: str($('order').value, 40),
    serial: str($('serial').value, 40),
    receipt: str($('receipt').value, 60),
    support: str($('support').value, 80),
  };
  const w = list.find((x) => x.id === editing);
  if (w) Object.assign(w, fields);
  else if (list.length < MAX) {
    const id = Math.max(0, ...list.map((x) => x.id)) + 1;
    list.push({ id, ...fields, notes: [] });
    editing = id;
  }
  save();
  render();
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
  list = list.filter((w) => w.id !== editing);
  editing = 0;
  fill(undefined);
  save();
  render();
});
$('noteform').addEventListener('submit', (e) => {
  e.preventDefault();
  const w = list.find((x) => x.id === editing);
  const text = str($('notetext').value, 160);
  if (!w || text === '') return;
  w.notes = [...w.notes, { d: dayKey(today()), text }].slice(-NOTES);
  $('notetext').value = '';
  save();
  render();
  $('notetext').focus();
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
fill(undefined);
render();
atMidnight();
