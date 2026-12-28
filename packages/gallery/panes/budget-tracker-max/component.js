// A budget book kept in dash.storage (one key per month): expenses by category with limits,
// a category ring, 12 months of history, recurring expenses and CSV export. No network.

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

const SVG = 'http://www.w3.org/2000/svg';
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = document.querySelector('.pane');
const TABS = /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[role="tab"]')
);
const MONTH_KEY = /^m:(\d{4}-\d{2})$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const KEEP_MONTHS = 24;
const COLOURS = [
  '#1a1c1f',
  '#c9f24d',
  '#3f5800',
  '#8a9099',
  '#a8d13a',
  '#5b6472',
  '#e3f7a8',
  '#c4c9d1',
];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thisMonth = () => dayKey(new Date()).slice(0, 7);
const shiftMonth = (month, by) => {
  const [y, m] = month.split('-').map(Number);
  return dayKey(new Date(y, m - 1 + by, 1)).slice(0, 7);
};
/** @type {(month: string, style?: 'long' | 'short') => string} */
const monthName = (month, style = 'long') =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString('en-GB', { month: style, year: 'numeric' });
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const state = {
  tab: 'month',
  view: thisMonth(),
  /** @type {Map<string, { id: string, d: string, a: number, c: string, n: string, r?: string }[]>} */
  months: new Map(),
  /** @type {{ id: string, day: number, a: number, c: string, n: string }[]} */
  recurring: [],
  budget: 2000,
  currency: 'USD',
  categories: ['Other'],
  /** @type {Map<string, number>} */
  limits: new Map(),
};

function money(value, whole = false) {
  const digits = whole ? { maximumFractionDigits: 0 } : {};
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: state.currency,
      ...digits,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: whole ? 0 : 2 })} ${state.currency}`;
  }
}

const amountOf = (v) => Math.round(Number(v) * 100) / 100;
const items = (month) => state.months.get(month) ?? [];
const total = (month) => items(month).reduce((sum, e) => sum + e.a, 0);

function cleanItems(list, month) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && DAY.test(String(e.d)) && String(e.d).startsWith(month) && amountOf(e.a) > 0)
    .map((e) => ({
      id: String(e.id ?? newId()).slice(0, 20),
      d: String(e.d),
      a: amountOf(e.a),
      c: String(e.c ?? 'Other').slice(0, 40),
      n: String(e.n ?? '').slice(0, 60),
      ...(e.r ? { r: String(e.r).slice(0, 20) } : {}),
    }));
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function removeButton(label, onClick) {
  const b = el('button', 'remove', '×');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

// ---- storage ----------------------------------------------------------------------------

async function saveMonth(month) {
  try {
    const list = items(month);
    if (list.length === 0) await dash.storage.remove(`m:${month}`);
    else await dash.storage.set(`m:${month}`, list);
    $('status').textContent = '';
  } catch (err) {
    $('status').textContent = `Could not save (${err.code ?? 'storage error'}).`;
  }
}

async function saveRecurring() {
  try {
    await dash.storage.set('recurring', state.recurring);
  } catch (err) {
    $('status').textContent = `Could not save (${err.code ?? 'storage error'}).`;
  }
}

// Recurring expenses are added once to the current month, on or after their day.
function applyRecurring() {
  const month = thisMonth();
  const today = new Date().getDate();
  const list = [...items(month)];
  let added = false;
  for (const r of state.recurring) {
    if (r.day > today || list.some((e) => e.r === r.id)) continue;
    list.push({ id: newId(), d: `${month}-${pad(r.day)}`, a: r.a, c: r.c, n: r.n, r: r.id });
    added = true;
  }
  if (!added) return;
  state.months.set(month, list);
  saveMonth(month);
}

// ---- rendering --------------------------------------------------------------------------

function renderSummary() {
  const spent = total(state.view);
  const left = state.budget - spent;
  pane.classList.toggle('over', left < 0);
  $('left').textContent = money(Math.abs(left));
  $('left-label').textContent = left < 0 ? 'over budget' : 'left to spend';
  $('spent').textContent = `${money(spent)} of ${money(state.budget)}`;
  const share = state.budget > 0 ? Math.min(100, (spent / state.budget) * 100) : 100;
  $('fill').style.width = `${share}%`;
  $('meter').setAttribute('aria-valuenow', String(Math.round(share)));
}

function renderMonth() {
  const list = [...items(state.view)].reverse().sort((a, b) => b.d.localeCompare(a.d));
  $('empty').hidden = list.length > 0;
  $('list').replaceChildren(
    ...list.map((e) => {
      const li = el('li');
      const when = el(
        'span',
        'when',
        new Date(`${e.d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      );
      const what = el('span', 'what', `${e.r ? '↻ ' : ''}${e.c}`);
      if (e.n) what.append(el('small', '', e.n));
      li.append(
        when,
        what,
        el('span', 'num', money(e.a)),
        removeButton(`Remove ${e.c} ${money(e.a)}`, () => {
          state.months.set(
            state.view,
            items(state.view).filter((x) => x.id !== e.id),
          );
          saveMonth(state.view);
          render();
        }),
      );
      return li;
    }),
  );
  // The date field stays inside the month on screen.
  const date = $('date');
  const [y, m] = state.view.split('-').map(Number);
  date.min = `${state.view}-01`;
  date.max = `${state.view}-${pad(new Date(y, m, 0).getDate())}`;
  if (!date.value.startsWith(state.view))
    date.value = state.view === thisMonth() ? dayKey(new Date()) : date.min;

  const csv = (months) => {
    const rows = [['date', 'category', 'note', 'amount', 'currency']];
    for (const month of months)
      for (const e of [...items(month)].sort((a, b) => a.d.localeCompare(b.d)))
        rows.push([e.d, e.c, e.n, e.a.toFixed(2), state.currency]);
    const text = rows
      .map((r) => r.map((v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(','))
      .join('\n');
    return `data:text/csv;charset=utf-8,${encodeURIComponent(text)}`;
  };
  $('csv-month').href = csv([state.view]);
  $('csv-month').download = `budget-${state.view}.csv`;
  $('csv-all').href = csv([...state.months.keys()].sort());
}

function arc(cx, cy, r, from, to) {
  const point = (t) => [cx + r * Math.sin(t * 2 * Math.PI), cy - r * Math.cos(t * 2 * Math.PI)];
  const [x1, y1] = point(from);
  const [x2, y2] = point(Math.min(to, from + 0.9999));
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function renderCategories() {
  const sums = new Map();
  for (const e of items(state.view)) sums.set(e.c, (sums.get(e.c) ?? 0) + e.a);
  for (const c of state.limits.keys()) if (!sums.has(c)) sums.set(c, 0);
  const rows = [...sums].sort((a, b) => b[1] - a[1]);
  const spent = total(state.view);
  const colour = new Map(rows.map(([c], i) => [c, COLOURS[i % COLOURS.length]]));

  const donut = $('donut');
  const parts = [];
  const ring = document.createElementNS(SVG, 'circle');
  ring.setAttribute('cx', '60');
  ring.setAttribute('cy', '60');
  ring.setAttribute('r', '46');
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', '#e4e7eb');
  ring.setAttribute('stroke-width', '18');
  parts.push(ring);
  let at = 0;
  for (const [c, sum] of rows) {
    if (spent <= 0 || sum <= 0) continue;
    const share = sum / spent;
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', arc(60, 60, 46, at, at + share));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', colour.get(c));
    path.setAttribute('stroke-width', '18');
    parts.push(path);
    at += share;
  }
  const label = document.createElementNS(SVG, 'text');
  label.setAttribute('x', '60');
  label.setAttribute('y', '64');
  label.setAttribute('text-anchor', 'middle');
  label.textContent = money(spent, true);
  parts.push(label);
  donut.replaceChildren(...parts);
  donut.setAttribute(
    'aria-label',
    spent > 0
      ? `Spending by category: ${rows
          .filter(([, s]) => s > 0)
          .map(([c, s]) => `${c} ${Math.round((s / spent) * 100)}%`)
          .join(', ')}`
      : 'No spending in this month',
  );

  $('cats').replaceChildren(
    ...rows.map(([c, sum]) => {
      const li = el('li');
      const swatch = el('span', 'swatch');
      swatch.style.background = colour.get(c);
      const limit = state.limits.get(c);
      const text = limit ? `${money(sum, true)} of ${money(limit, true)}` : money(sum, true);
      const name = el('span', 'what', c);
      if (limit && sum > limit)
        name.append(el('span', 'flag', ` over by ${money(sum - limit, true)}`));
      const bar = el('span', `bar${limit && sum > limit ? ' over' : ''}`);
      const fill = el('span');
      const scale = limit || Math.max(...rows.map(([, s]) => s), 1);
      fill.style.width = `${Math.min(100, (sum / scale) * 100)}%`;
      bar.append(fill);
      li.append(swatch, name, el('span', 'num', text), bar);
      return li;
    }),
  );
}

function renderHistory() {
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(state.view, i - 11));
  const sums = months.map(total);
  const top = Math.max(state.budget, ...sums, 1);
  const chart = $('bars');
  const parts = [];
  const h = 105;
  const w = 360 / 12;
  months.forEach((month, i) => {
    const bar = document.createElementNS(SVG, 'rect');
    const height = Math.max((sums[i] / top) * h, sums[i] > 0 ? 1 : 0);
    bar.setAttribute('x', String(i * w + 4));
    bar.setAttribute('y', String(5 + h - height));
    bar.setAttribute('width', String(w - 8));
    bar.setAttribute('height', String(height));
    bar.setAttribute('rx', '3');
    bar.setAttribute(
      'fill',
      month === state.view ? '#c9f24d' : sums[i] > state.budget ? '#b3261e' : '#1a1c1f',
    );
    const label = document.createElementNS(SVG, 'text');
    label.setAttribute('x', String(i * w + w / 2));
    label.setAttribute('y', '126');
    label.setAttribute('text-anchor', 'middle');
    label.textContent = new Date(`${month}-15T12:00:00`).toLocaleDateString('en-GB', {
      month: 'narrow',
    });
    parts.push(bar, label);
  });
  if (state.budget > 0) {
    const line = document.createElementNS(SVG, 'line');
    const y = String(5 + h - (state.budget / top) * h);
    line.setAttribute('x1', '0');
    line.setAttribute('x2', '360');
    line.setAttribute('y1', y);
    line.setAttribute('y2', y);
    line.setAttribute('stroke', '#3f5800');
    line.setAttribute('stroke-dasharray', '4 3');
    parts.push(line);
  }
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    `Spending per month from ${monthName(months[0])} to ${monthName(months[11])} against a budget of ${money(state.budget, true)}`,
  );

  $('months').replaceChildren(
    ...months
      .map((month, i) => /** @type {[string, number]} */ ([month, sums[i]]))
      .filter(([month, sum]) => sum > 0 || month === state.view)
      .reverse()
      .map(([month, sum]) => {
        const li = el('li');
        const diff = state.budget - sum;
        li.append(
          el('span', 'what', monthName(month, 'short')),
          el('span', 'num', money(sum, true)),
          el(
            'span',
            `num ${diff >= 0 ? 'good' : 'bad'}`,
            `${diff >= 0 ? 'under' : 'over'} ${money(Math.abs(diff), true)}`,
          ),
        );
        return li;
      }),
  );
}

function renderRecurring() {
  $('recurring').replaceChildren(
    ...[...state.recurring]
      .sort((a, b) => a.day - b.day)
      .map((r) => {
        const li = el('li');
        const what = el('span', 'what', r.c);
        if (r.n) what.append(el('small', '', r.n));
        li.append(
          el('span', 'when', `Day ${r.day}`),
          what,
          el('span', 'num', money(r.a)),
          removeButton(`Stop ${r.c} ${money(r.a)} on day ${r.day}`, () => {
            state.recurring = state.recurring.filter((x) => x.id !== r.id);
            saveRecurring();
            render();
          }),
        );
        return li;
      }),
  );
  if (state.recurring.length === 0)
    $('recurring').append(el('li', 'muted', 'Nothing recurring yet.'));
}

function render() {
  $('month').textContent = monthName(state.view);
  $('next').disabled = state.view >= thisMonth();
  for (const tab of TABS) {
    const on = tab.dataset.tab === state.tab;
    tab.setAttribute('aria-selected', String(on));
    $(`panel-${tab.dataset.tab}`).hidden = !on;
  }
  renderSummary();
  if (state.tab === 'month') renderMonth();
  if (state.tab === 'cats') renderCategories();
  if (state.tab === 'history') renderHistory();
  if (state.tab === 'recurring') renderRecurring();
}

// ---- events -----------------------------------------------------------------------------

for (const tab of TABS)
  tab.addEventListener('click', () => {
    state.tab = tab.dataset.tab;
    render();
  });
$('prev').addEventListener('click', () => {
  state.view = shiftMonth(state.view, -1);
  render();
});
$('next').addEventListener('click', () => {
  if (state.view < thisMonth()) state.view = shiftMonth(state.view, 1);
  render();
});

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const a = amountOf($('amount').value);
  const d = $('date').value;
  if (!(a > 0) || !DAY.test(d)) return;
  const month = d.slice(0, 7);
  state.months.set(month, [
    ...items(month),
    {
      id: newId(),
      d,
      a,
      c: $('category').value || 'Other',
      n: $('note').value.trim().slice(0, 60),
    },
  ]);
  $('amount').value = '';
  $('note').value = '';
  saveMonth(month);
  render();
});

$('add-recurring').addEventListener('submit', (event) => {
  event.preventDefault();
  const a = amountOf($('r-amount').value);
  const day = Math.round(Number($('r-day').value));
  if (!(a > 0) || !(day >= 1 && day <= 28) || state.recurring.length >= 30) return;
  state.recurring.push({
    id: newId(),
    day,
    a,
    c: $('r-category').value || 'Other',
    n: $('r-note').value.trim().slice(0, 60),
  });
  $('r-amount').value = '';
  $('r-note').value = '';
  saveRecurring();
  applyRecurring();
  render();
});

function applyProps(props) {
  const budget = Number(props.budget);
  state.budget = Number.isFinite(budget) && budget >= 0 ? budget : 2000;
  const currency = String(props.currency ?? '')
    .trim()
    .toUpperCase();
  state.currency = /^[A-Z]{3}$/u.test(currency) ? currency : 'USD';
  const cats = (Array.isArray(props.categories) ? props.categories : [])
    .map((c) => String(c).trim().slice(0, 40))
    .filter(Boolean);
  state.categories = cats.length ? [...new Set(cats)] : ['Other'];
  state.limits = new Map();
  for (const item of Array.isArray(props.limits) ? props.limits : []) {
    const [name, value] = String(item).split('=');
    const limit = Number(value);
    if (name?.trim() && Number.isFinite(limit) && limit > 0)
      state.limits.set(name.trim().slice(0, 40), limit);
  }
  for (const id of ['category', 'r-category']) {
    const select = $(id);
    const chosen = select.value;
    select.replaceChildren(
      ...state.categories.map((c) => {
        const o = el('option', '', c);
        o.value = c;
        return o;
      }),
    );
    if (state.categories.includes(chosen)) select.value = chosen;
  }
  render();
}

async function start() {
  applyProps(dash.props);
  try {
    const keys = await dash.storage.keys();
    const oldest = shiftMonth(thisMonth(), -(KEEP_MONTHS - 1));
    for (const key of keys) {
      const month = MONTH_KEY.exec(key)?.[1];
      if (!month) continue;
      if (month < oldest) {
        await dash.storage.remove(key);
        continue;
      }
      state.months.set(month, cleanItems(await dash.storage.get(key), month));
    }
    const recurring = await dash.storage.get('recurring');
    state.recurring = (Array.isArray(recurring) ? recurring : [])
      .filter((r) => r && amountOf(r.a) > 0 && Number(r.day) >= 1 && Number(r.day) <= 28)
      .map((r) => ({
        id: String(r.id ?? newId()).slice(0, 20),
        day: Math.round(Number(r.day)),
        a: amountOf(r.a),
        c: String(r.c ?? 'Other').slice(0, 40),
        n: String(r.n ?? '').slice(0, 60),
      }))
      .slice(0, 30);
  } catch (err) {
    $('status').textContent = `Could not read storage (${err.code ?? 'storage error'}).`;
  }
  applyRecurring();
  render();
}

dash.onProps(applyProps);
start();
// Catch a new day or month (and a recurring expense that falls due) while the pane stays open.
let lastDay = dayKey(new Date());
setInterval(() => {
  const today = dayKey(new Date());
  if (today === lastDay) return;
  if (state.view === lastDay.slice(0, 7)) state.view = today.slice(0, 7);
  lastDay = today;
  applyRecurring();
  render();
}, 60_000);
