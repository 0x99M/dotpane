// Net worth over time: accounts by category kept in dash.storage, with this month's totals saved
// to a monthly history as you edit, a chart of net worth, assets and debts, a breakdown by
// category and a CSV of every month. No network.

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
const ASSETS = ['Cash', 'Investments', 'Retirement', 'Property', 'Vehicles', 'Other assets'];
const DEBTS = ['Mortgage', 'Loans', 'Credit cards', 'Other debts'];
const CATS = [...ASSETS, ...DEBTS];
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let tab = 'accounts';

/** @type {{ id: string, n: string, v: number, c: string }[]} */
let rows = [];
/** @type {Record<string, { a: number, d: number }>} */
let history = {};

const rawRows = await dash.storage.get('accounts').catch(() => undefined);
if (Array.isArray(rawRows))
  rows = rawRows
    .filter((r) => r && Number.isFinite(Number(r.v)))
    .slice(0, 80)
    .map((r) => ({
      id: String(r.id ?? Math.random().toString(36).slice(2)).slice(0, 20),
      n: String(r.n ?? '').slice(0, 40) || 'Unnamed',
      v: Math.max(0, Number(r.v)),
      c: CATS.includes(r.c) ? r.c : 'Other assets',
    }));
const rawHist = /** @type {any} */ (await dash.storage.get('history').catch(() => undefined));
if (rawHist && typeof rawHist === 'object')
  for (const [m, h] of Object.entries(rawHist))
    if (/^\d{4}-\d{2}/.test(m) && Number.isFinite(Number(h?.a)) && Number.isFinite(Number(h?.d)))
      history[m.slice(0, 7)] = { a: Number(h.a), d: Number(h.d) };
const savedTab = await dash.storage.get('tab').catch(() => undefined);
if (savedTab === 'history' || savedTab === 'breakdown') tab = savedTab;

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));
const isDebt = (c) => DEBTS.includes(c);
const signed = (n) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${money.format(Math.abs(n))}`;
const pad = (n) => String(n).padStart(2, '0');
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const monthName = (key, long = false) =>
  new Date(`${key}-15T12:00:00`).toLocaleDateString('en-GB', {
    month: 'short',
    year: long ? 'numeric' : '2-digit',
  });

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

function sums() {
  const a = rows.filter((r) => !isDebt(r.c)).reduce((s, r) => s + r.v, 0);
  const d = rows.filter((r) => isDebt(r.c)).reduce((s, r) => s + r.v, 0);
  return { a, d };
}

let saveTimer;
function save() {
  const now = monthKey(new Date());
  history[now] = sums();
  const keep = Object.keys(history).sort().slice(-60);
  history = Object.fromEntries(keep.map((k) => [k, history[k]]));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    Promise.all([dash.storage.set('accounts', rows), dash.storage.set('history', history)]).catch(
      (err) => {
        $('error').textContent = `Not saved (${err.code ?? 'error'})`;
        $('error').hidden = false;
      },
    );
  }, 800);
}

function cards() {
  const { a, d } = sums();
  const now = monthKey(new Date());
  const months = Object.keys(history)
    .filter((k) => k < now)
    .sort();
  const prev = months.at(-1);
  const yearAgo =
    months.find(
      (k) => k >= monthKey(new Date(new Date().getFullYear() - 1, new Date().getMonth(), 15)),
    ) ?? months[0];
  $('net').textContent = (a - d < 0 ? '−' : '') + money.format(Math.abs(a - d));
  $('month').textContent = prev
    ? signed(a - d - (history[prev].a - history[prev].d))
    : 'First month';
  $('year-label').textContent = yearAgo ? `Since ${monthName(yearAgo, true)}` : 'Over 12 months';
  $('year').textContent = yearAgo ? signed(a - d - (history[yearAgo].a - history[yearAgo].d)) : '—';
  $('ratio').textContent = a > 0 ? `${Math.round((d / a) * 100)}%` : d > 0 ? 'All debt' : '—';
}

function drawAccounts() {
  const sorted = [...rows].sort((x, y) => CATS.indexOf(x.c) - CATS.indexOf(y.c) || y.v - x.v);
  $('empty').hidden = rows.length > 0;
  $('list').replaceChildren(
    ...sorted.map((r) => {
      const li = el('li');
      const input = el('input');
      input.inputMode = 'decimal';
      input.value = String(r.v);
      input.setAttribute('aria-label', `${r.n} amount`);
      input.addEventListener('input', () => {
        r.v = num(input.value) || 0;
        save();
        cards();
      });
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${r.n}`);
      remove.addEventListener('click', () => {
        rows = rows.filter((x) => x !== r);
        save();
        update();
      });
      li.append(
        el('span', r.n, 'grow'),
        el('span', r.c, `cat ${isDebt(r.c) ? 'd' : 'a'}`),
        input,
        remove,
      );
      return li;
    }),
  );
}

function drawHistory() {
  const keys = Object.keys(history).sort().slice(-36);
  const pts = keys.map((k) => history[k]);
  const top = Math.max(1, ...pts.map((p) => Math.max(p.a, p.d)));
  const low = Math.min(0, ...pts.map((p) => p.a - p.d));
  const y = (v) => 146 - ((v - low) / (top - low)) * 140;
  const x = (i) => (keys.length < 2 ? 200 : (i / (keys.length - 1)) * 400);
  const line = (vals, cls) =>
    svg('polyline', {
      points: vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
      class: cls,
    });
  const parts = [
    svg('line', { x1: 0, x2: 400, y1: y(0), y2: y(0), class: 'grid' }),
    line(
      pts.map((p) => p.a),
      'assets',
    ),
    line(
      pts.map((p) => p.d),
      'debts',
    ),
    line(
      pts.map((p) => p.a - p.d),
      'net',
    ),
  ];
  if (keys.length === 1)
    parts.push(svg('circle', { cx: 200, cy: y(pts[0].a - pts[0].d), r: 4, class: 'dot' }));
  $('chart').replaceChildren(...parts);
  const first = pts[0];
  const last = pts.at(-1);
  $('chart').setAttribute(
    'aria-label',
    first && last
      ? `Net worth by month from ${monthName(keys[0], true)} (${money.format(first.a - first.d)}) to ${monthName(keys.at(-1) ?? keys[0], true)} (${money.format(last.a - last.d)})`
      : 'No history yet',
  );
  $('ax0').textContent = keys[0] ? monthName(keys[0]) : '';
  $('ax1').textContent = keys.length > 2 ? monthName(keys[Math.floor(keys.length / 2)]) : '';
  $('ax2').textContent = keys.length > 1 ? monthName(keys.at(-1) ?? '') : '';
  const csv = [
    'month,assets,debts,net worth',
    ...Object.keys(history)
      .sort()
      .map(
        (k) =>
          `${k},${history[k].a.toFixed(2)},${history[k].d.toFixed(2)},${(history[k].a - history[k].d).toFixed(2)}`,
      ),
  ].join('\n');
  $('csv').href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
}

function drawBreakdown() {
  const { a, d } = sums();
  const totals = CATS.map((c) => ({
    c,
    v: rows.filter((r) => r.c === c).reduce((s, r) => s + r.v, 0),
  })).filter((t) => t.v > 0);
  const top = Math.max(1, ...totals.map((t) => t.v));
  $('cats').replaceChildren(
    ...totals.map((t) => {
      const li = el('li');
      const bar = el('span', undefined, 'track');
      const fill = el('i', undefined, isDebt(t.c) ? 'd' : 'a');
      fill.style.width = `${(t.v / top) * 100}%`;
      bar.append(fill);
      const share = isDebt(t.c) ? (d ? t.v / d : 0) : a ? t.v / a : 0;
      li.append(
        el('span', t.c, 'label'),
        bar,
        el('span', money.format(t.v), 'num'),
        el('span', `${Math.round(share * 100)}%`, 'sub'),
      );
      return li;
    }),
  );
  if (totals.length === 0)
    $('cats').replaceChildren(el('li', 'Nothing to break down yet.', 'muted'));
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['accounts', 'history', 'breakdown']) $(`panel-${t}`).hidden = t !== tab;
  cards();
  if (tab === 'accounts') drawAccounts();
  if (tab === 'history') drawHistory();
  if (tab === 'breakdown') drawBreakdown();
}

for (const [label, list] of [
  ['Own', ASSETS],
  ['Owe', DEBTS],
]) {
  const group = document.createElement('optgroup');
  group.label = String(label);
  for (const c of list) group.append(el('option', c));
  $('cat').append(group);
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = String($('name').value).trim().slice(0, 40);
  const v = num($('amount').value);
  if (!n || $('amount').value.trim() === '' || !(v >= 0)) return;
  if (rows.length >= 80) {
    $('error').textContent = 'The list holds 80 accounts.';
    $('error').hidden = false;
    return;
  }
  rows.push({
    id: Date.now().toString(36),
    n,
    v,
    c: CATS.includes($('cat').value) ? $('cat').value : 'Cash',
  });
  $('name').value = '';
  $('amount').value = '';
  save();
  update();
  $('name').focus();
});
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'accounts';
    dash.storage.set('tab', tab).catch(() => undefined);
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
// This month's totals join the history as soon as the pane opens with accounts in it.
if (rows.length > 0 && !history[monthKey(new Date())]) save();
dash.onProps(applyProps);
applyProps(dash.props);
