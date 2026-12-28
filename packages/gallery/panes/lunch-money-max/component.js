// Lunch Money's v2 API with the user's token: every 15 minutes the month's summary with the three
// months before (budgets vs actual); hourly the recurring items and all accounts (net worth, one
// point a day kept in dash.storage); category names and currency once a day.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const $$ = (sel) => /** @type {HTMLElement[]} */ ([...document.querySelectorAll(sel)]);
const API = 'https://api.lunchmoney.dev/v2';
const HEADERS = { authorization: 'Bearer {{secrets.LUNCH_MONEY_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_590_000;
const LIABILITIES = new Set(['credit', 'loan', 'other liability']);
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long' });
const SHORT = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

let view = 'Budgets';
/** @type {{ at: string, currency: string, cats: Record<string, { name: string, income: boolean, excluded: boolean, group: boolean }> } | null} */
let meta = null;
/** @type {any} */
let summary = null;
/** @type {any[]} */
let recurring = [];
/** @type {any[]} */
let accounts = [];
/** @type {Record<string, number>} day → net worth */
let worthDays = {};
let recurringAt = 0;
let accountsAt = 0;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const utc = (s) => new Date(`${s}T00:00:00Z`);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function money(v, compact = false) {
  if (!finite(v)) return '–';
  const currency = (meta?.currency || 'usd').toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}),
    }).format(v);
  } catch {
    return v.toFixed(2);
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Lunch Money token in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Lunch Money took too long — trying again soon';
  return `Lunch Money call failed (${code})`;
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) {
    const text =
      res.status === 401
        ? 'Lunch Money answered 401 — check the token'
        : res.status === 429
          ? 'Lunch Money is busy — trying again later'
          : `Lunch Money answered ${res.status}`;
    throw Object.assign(new Error(text), { status: res.status });
  }
  return res.json();
}

function monthRange() {
  const now = new Date();
  return [
    ymd(new Date(now.getFullYear(), now.getMonth(), 1)),
    ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  ];
}

const nameOf = (id) => meta?.cats[String(id)]?.name ?? 'Uncategorized';
const spentOf = (t) => (t?.other_activity ?? 0) + (t?.recurring_activity ?? 0);

function drawBudgets() {
  const cats = (Array.isArray(summary?.categories) ? summary.categories : []).filter((c) => {
    const info = meta?.cats[String(c.category_id)];
    return info && !info.income && !info.excluded && !info.group;
  });
  const budgeted = cats.filter((c) => finite(c.totals?.budgeted));
  const other = cats.filter((c) => !finite(c.totals?.budgeted) && spentOf(c.totals) > 0);
  const nodes = [];
  if (budgeted.length) nodes.push(el('li', 'group', 'Budgeted'));
  budgeted.sort(
    (a, b) =>
      spentOf(b.totals) / (b.totals.budgeted || 1) - spentOf(a.totals) / (a.totals.budgeted || 1),
  );
  for (const c of budgeted) {
    const spent = spentOf(c.totals);
    const budget = c.totals.budgeted;
    const over = spent > budget;
    const li = el('li', `row${over ? ' over' : ''}`);
    const left = finite(c.totals.available) ? c.totals.available : budget - spent;
    const track = el('div', 'track');
    const fill = el('div', 'fill');
    fill.style.width = `${(budget > 0 ? Math.min(spent / budget, 1) * 100 : spent > 0 ? 100 : 0).toFixed(1)}%`;
    track.append(fill);
    const spark = el('div', 'spark');
    const occ = Array.isArray(c.occurrences) ? c.occurrences.slice(-4) : [];
    const peak = Math.max(1, ...occ.map((o) => Math.max(spentOf(o), o.budgeted ?? 0)));
    for (const o of occ) {
      const bar = el(
        'i',
        `${o.in_range ? 'now' : ''}${spentOf(o) > (o.budgeted ?? Infinity) ? ' over' : ''}`,
      );
      bar.style.height = `${Math.max((spentOf(o) / peak) * 14, 1).toFixed(1)}px`;
      bar.title = `${SHORT.format(utc(o.start_date))}: ${money(spentOf(o))} of ${finite(o.budgeted) ? money(o.budgeted) : 'no budget'}`;
      spark.append(bar);
    }
    spark.setAttribute('aria-label', 'Spent in the last four months');
    li.append(
      el('span', 'name', nameOf(c.category_id)),
      el('span', 'sub', `${money(spent)} of ${money(budget)}`),
      el('span', 'amt', over ? `${money(spent - budget)} over` : `${money(left)} left`),
      track,
      spark,
    );
    nodes.push(li);
  }
  if (other.length) nodes.push(el('li', 'group', 'Spent without a budget'));
  for (const c of other.sort((a, b) => spentOf(b.totals) - spentOf(a.totals))) {
    const li = el('li', 'row');
    li.append(
      el('span', 'name', nameOf(c.category_id)),
      el('span', 'sub', ''),
      el('span', 'amt', money(spentOf(c.totals))),
    );
    nodes.push(li);
  }
  if (!nodes.length) nodes.push(el('li', 'group', 'No budgets or spending this month yet'));
  $('budgetList').replaceChildren(...nodes);
  const total =
    cats.reduce((s, c) => s + Math.max(spentOf(c.totals), 0), 0) +
    (summary?.totals?.outflow?.uncategorized ?? 0);
  $('spent').textContent = summary ? money(total) : '–';
  $('budgeted').textContent = summary
    ? money(budgeted.reduce((s, c) => s + c.totals.budgeted, 0))
    : '–';
  $('monthName').textContent = `Spent in ${MONTH.format(new Date())}`;
}

function drawRecurring() {
  let paid = 0;
  let due = 0;
  const rows = [];
  for (const r of recurring) {
    const amount = Math.abs(
      r.transaction_criteria?.to_base ?? Number(r.transaction_criteria?.amount),
    );
    const name =
      r.overrides?.payee ?? r.transaction_criteria?.payee ?? r.description ?? 'Recurring item';
    const income = meta?.cats[String(r.overrides?.category_id)]?.income === true;
    for (const f of r.matches?.found_transactions ?? []) {
      rows.push({ name, amount, date: f.date, paid: true, income });
      if (!income && finite(amount)) paid += amount;
    }
    for (const d of r.matches?.missing_transaction_dates ?? []) {
      rows.push({ name, amount, date: d, paid: false, income });
      if (!income && finite(amount)) due += amount;
    }
  }
  rows.sort((a, b) => Number(a.paid) - Number(b.paid) || (a.date < b.date ? -1 : 1));
  $('recurringHead').textContent = rows.length
    ? `Bills this month: ${money(paid)} paid, ${money(due)} still expected`
    : 'No recurring items expected this month';
  $('recurringList').replaceChildren(
    ...rows.map((r) => {
      const li = el('li', `row ${r.paid ? 'paid' : 'due'}`);
      const name = el('span', 'name', r.name);
      if (r.income) name.append(el('span', 'tag', 'Income'));
      li.append(
        name,
        el('span', 'sub', `${r.paid ? 'Paid' : 'Expected'} ${DAY.format(utc(r.date))}`),
        el('span', 'amt', money(r.amount)),
      );
      return li;
    }),
  );
}

function netWorth() {
  let worth = 0;
  for (const a of accounts) worth += a.liability ? -Math.abs(a.value) : a.value;
  return worth;
}

function drawWorth() {
  const nodes = [];
  for (const [label, liability] of /** @type {[string, boolean][]} */ ([
    ['Assets', false],
    ['Liabilities', true],
  ])) {
    const list = accounts
      .filter((a) => a.liability === liability)
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    if (!list.length) continue;
    nodes.push(
      el('li', 'group', `${label} · ${money(list.reduce((s, a) => s + Math.abs(a.value), 0))}`),
    );
    for (const a of list) {
      const li = el('li', `row${liability ? ' liability' : ''}`);
      li.append(
        el('span', 'name', a.name),
        el('span', 'sub', a.type),
        el('span', 'amt', money(Math.abs(a.value))),
      );
      nodes.push(li);
    }
  }
  $('accountList').replaceChildren(
    ...(nodes.length ? nodes : [el('li', 'group', 'No accounts yet')]),
  );
  $('worthTop').textContent = accounts.length ? money(netWorth()) : '–';
  const points = Object.entries(worthDays)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([d, v]) => [utc(d).getTime(), v]);
  const svg = $('chart');
  if (points.length < 2) {
    svg.replaceChildren();
    $('chartNote').textContent = 'The chart starts once the pane has seen two days.';
    return;
  }
  const x0 = points[0][0];
  const x1 = points.at(-1)[0];
  let lo = Math.min(...points.map((p) => p[1]));
  let hi = Math.max(...points.map((p) => p[1]));
  const padding = (hi - lo) * 0.1 || Math.abs(hi) * 0.02 || 1;
  lo -= padding;
  hi += padding;
  const x = (t) => ((t - x0) / (x1 - x0 || 1)) * 400;
  const y = (v) => 120 - ((v - lo) / (hi - lo)) * 120;
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`)
    .join('');
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${d}L400,120L0,120Z`);
  const line = document.createElementNS(SVG, 'path');
  line.setAttribute('class', 'line');
  line.setAttribute('d', d);
  svg.replaceChildren(area, line);
  const change = points.at(-1)[1] - points[0][1];
  $('chartNote').textContent =
    `${DAY.format(new Date(x0))} – ${DAY.format(new Date(x1))}: ${change >= 0 ? '+' : '−'}${money(Math.abs(change), true)}`;
}

function show() {
  for (const b of $$('[data-view]'))
    b.setAttribute('aria-selected', String(b.dataset.view === view));
  $('budgets').hidden = view !== 'Budgets';
  $('recurring').hidden = view !== 'Recurring';
  $('worth').hidden = view !== 'Net worth';
  drawBudgets();
  drawRecurring();
  drawWorth();
}

async function loadMeta() {
  const day = ymd(new Date());
  if (meta?.at === day) return;
  const [me, list] = await Promise.all([get('/me'), get('/categories?format=flattened')]);
  /** @type {Record<string, any>} */
  const cats = {};
  for (const c of Array.isArray(list?.categories) ? list.categories : [])
    cats[String(c.id)] = {
      name: String(c.name ?? 'Unnamed'),
      income: c.is_income === true,
      excluded: c.exclude_from_totals === true,
      group: c.is_group === true,
    };
  meta = { at: day, currency: String(me?.primary_currency ?? 'usd'), cats };
  await dash.storage.set('meta', meta);
}

async function loadAccounts() {
  const [manual, plaid] = await Promise.all([get('/manual_accounts'), get('/plaid_accounts')]);
  const list = [];
  for (const a of Array.isArray(manual?.manual_accounts) ? manual.manual_accounts : []) {
    if (a.closed_on || a.status === 'closed') continue;
    list.push({
      name: a.display_name || a.name,
      type: String(a.subtype ?? a.type ?? ''),
      value: Number(a.to_base),
      liability: LIABILITIES.has(a.type),
    });
  }
  for (const a of Array.isArray(plaid?.plaid_accounts) ? plaid.plaid_accounts : []) {
    if (a.status === 'closed') continue;
    list.push({
      name: a.display_name || a.name,
      type: String(a.subtype ?? a.type ?? ''),
      value: Number(a.to_base),
      liability: LIABILITIES.has(a.type),
    });
  }
  accounts = list.filter((a) => finite(a.value));
  accountsAt = Date.now();
  worthDays[ymd(new Date())] = Math.round(netWorth() * 100) / 100;
  const keep = Object.keys(worthDays).sort().slice(-400);
  worthDays = Object.fromEntries(keep.map((k) => [k, worthDays[k]]));
  await dash.storage.set('worth', worthDays);
}

async function load() {
  try {
    await loadMeta();
    const [start, end] = monthRange();
    const jobs = [
      get(
        `/summary?start_date=${start}&end_date=${end}&include_totals=true&include_occurrences=true&include_past_budget_dates=true`,
      ).then((s) => {
        summary = s;
      }),
    ];
    if (Date.now() - recurringAt > HOUR)
      jobs.push(
        get(`/recurring_items?start_date=${start}&end_date=${end}`).then((r) => {
          recurring = Array.isArray(r?.recurring_items) ? r.recurring_items : [];
          recurringAt = Date.now();
        }),
      );
    if (Date.now() - accountsAt > HOUR) jobs.push(loadAccounts());
    const results = await Promise.allSettled(jobs);
    show();
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && failed.status === 'rejected') throw failed.reason;
    say(
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`,
    );
  } catch (err) {
    say(err.code ? dashText(err.code) : err.message || 'Could not read Lunch Money', true);
  }
}

for (const b of $$('[data-view]'))
  b.addEventListener('click', () => {
    view = b.dataset.view;
    show();
  });

function setProps(props) {
  view = ['Budgets', 'Recurring', 'Net worth'].includes(String(props.view))
    ? String(props.view)
    : 'Budgets';
}

setProps(dash.props);
show();
void Promise.all([
  dash.storage.get('meta').catch(() => undefined),
  dash.storage.get('worth').catch(() => undefined),
]).then(([m, w]) => {
  meta = /** @type {any} */ (m) ?? null;
  worthDays = w && typeof w === 'object' ? /** @type {any} */ (w) : {};
  dash.refresh(900, load);
});
dash.onProps((props) => {
  setProps(props);
  show();
});
