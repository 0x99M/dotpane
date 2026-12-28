// A YNAB plan with the user's personal access token: every 10 minutes the current month and the
// accounts, hourly the monthly totals, daily the currency format. Flags overspent and
// underfunded categories, adds up net worth and can POST a new transaction.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const $$ = (sel) => /** @type {HTMLElement[]} */ ([...document.querySelectorAll(sel)]);
const API = 'https://api.ynab.com/v1';
const HEADERS = { authorization: 'Bearer {{secrets.YNAB_TOKEN}}' };
const SKIP_GROUPS = new Set([
  'Internal Master Category',
  'Credit Card Payments',
  'Hidden Categories',
]);
const SVG = 'http://www.w3.org/2000/svg';
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
const SHORT = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });

let plan = 'last-used';
let view = 'Budget';
let filter = 'all';
/** @type {any} */
let month = null;
/** @type {any[]} */
let accounts = [];
/** @type {{ at: string, format: any } | null} */
let settings = null;
let monthsAt = 0;

const today = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Milliunits in the plan's own currency format, when YNAB told us it. */
function fmt(milli) {
  if (typeof milli !== 'number' || !Number.isFinite(milli)) return '–';
  const f = settings?.format;
  const digits = Number.isInteger(f?.decimal_digits) ? f.decimal_digits : 2;
  const abs = Math.abs(milli) / 1000;
  let text = abs.toFixed(digits);
  if (f) {
    const [int, dec] = text.split('.');
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/gu, String(f.group_separator ?? ','));
    text = dec ? `${grouped}${String(f.decimal_separator ?? '.')}${dec}` : grouped;
    const symbol = f.display_symbol === false ? '' : String(f.currency_symbol ?? '');
    text = f.symbol_first ? `${symbol}${text}` : `${text}${symbol ? ` ${symbol}` : ''}`;
  } else
    text = abs.toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  return `${milli < 0 ? '-' : ''}${text}`;
}

/** YNAB's own formatted string when present. */
function money(obj, key) {
  const formatted = obj?.[`${key}_formatted`];
  return typeof formatted === 'string' && formatted !== '' ? formatted : fmt(obj?.[key]);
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
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your YNAB token in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'YNAB took too long — trying again soon';
  return `YNAB call failed (${code})`;
}

/** @returns {Promise<any>} */
async function call(path, init = {}) {
  const res = await dash.fetch(`${API}/plans/${encodeURIComponent(plan)}${path}`, {
    headers: HEADERS,
    ...init,
  });
  /** @type {any} */
  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const detail = typeof body?.error?.detail === 'string' ? body.error.detail : '';
    const text =
      res.status === 401
        ? 'YNAB answered 401 — check the token'
        : res.status === 404
          ? 'YNAB answered 404 — check the plan id'
          : res.status === 429
            ? 'YNAB allows 200 calls an hour — trying again later'
            : `YNAB answered ${res.status}${detail ? ` — ${detail}` : ''}`;
    throw Object.assign(new Error(text), { status: res.status });
  }
  return body?.data ?? {};
}

const shown = (c) =>
  !c.hidden && !c.deleted && !c.internal && !SKIP_GROUPS.has(c.category_group_name);
const overspent = (c) => (c.balance ?? 0) < 0;
const underfunded = (c) => (c.goal_under_funded ?? 0) > 0;

function catRow(c) {
  const li = el('li', 'row');
  li.dataset.dashPrivate = '';
  if (overspent(c)) li.classList.add('negative');
  else if (underfunded(c)) li.classList.add('under');
  const spent = Math.max(-(c.activity ?? 0), 0);
  const assigned = Math.max(c.budgeted ?? 0, 0);
  const share = assigned > 0 ? Math.min(spent / assigned, 1) : spent > 0 ? 1 : 0;
  const sub = underfunded(c)
    ? `needs ${money(c, 'goal_under_funded')}`
    : `${fmt(spent)} of ${money(c, 'budgeted')}`;
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  fill.style.width = `${(share * 100).toFixed(1)}%`;
  track.append(fill);
  li.append(
    el('span', 'name', c.name),
    el('span', 'sub', sub),
    el('span', 'amt', money(c, 'balance')),
    track,
  );
  return li;
}

function drawBudget() {
  const cats = (month?.categories ?? []).filter(shown);
  const over = cats.filter(overspent);
  const under = cats.filter(underfunded);
  const alerts = $('alerts');
  alerts.hidden = over.length === 0 && under.length === 0;
  const lines = [];
  if (over.length)
    lines.push(
      el('b', '', `Overspent: ${over.map((c) => `${c.name} ${money(c, 'balance')}`).join(', ')}`),
    );
  if (under.length)
    lines.push(
      el(
        'span',
        '',
        `${under.length} goal${under.length === 1 ? '' : 's'} still need money this month`,
      ),
    );
  alerts.replaceChildren(...lines);
  for (const b of $$('[data-filter]'))
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  const list = cats.filter((c) =>
    filter === 'over'
      ? overspent(c)
      : filter === 'under'
        ? underfunded(c)
        : c.budgeted || c.activity || c.balance,
  );
  const nodes = [];
  let group = null;
  for (const c of list) {
    if (c.category_group_name !== group) {
      group = c.category_group_name;
      nodes.push(el('li', 'group', group ?? 'Other'));
    }
    nodes.push(catRow(c));
  }
  if (!nodes.length)
    nodes.push(
      el(
        'li',
        'group',
        filter === 'all' ? 'No categories with money in them' : 'Nothing here — well done',
      ),
    );
  $('cats').replaceChildren(...nodes);
}

function drawAccounts() {
  const open = accounts.filter((a) => !a.closed && !a.deleted);
  let worth = 0;
  const nodes = [];
  for (const [label, onBudget] of /** @type {[string, boolean][]} */ ([
    ['Budget accounts', true],
    ['Tracking accounts', false],
  ])) {
    const list = open.filter((a) => Boolean(a.on_budget) === onBudget);
    if (!list.length) continue;
    const sum = list.reduce((s, a) => s + (a.balance ?? 0), 0);
    worth += sum;
    const head = el('li', 'group', `${label} · ${fmt(sum)}`);
    head.dataset.dashPrivate = '';
    nodes.push(head);
    for (const a of list) {
      const li = el('li', 'row');
      li.dataset.dashPrivate = '';
      if ((a.balance ?? 0) < 0) li.classList.add('negative');
      const uncleared =
        (a.uncleared_balance ?? 0) !== 0
          ? `${money(a, 'uncleared_balance')} uncleared`
          : String(a.type ?? '');
      li.append(
        el('span', 'name', a.name),
        el('span', 'sub', uncleared),
        el('span', 'amt', money(a, 'balance')),
      );
      nodes.push(li);
    }
  }
  $('worth').textContent = open.length ? fmt(worth) : '–';
  $('accts').replaceChildren(...(nodes.length ? nodes : [el('li', 'group', 'No open accounts')]));
}

function option(value, text) {
  const o = /** @type {HTMLOptionElement} */ (document.createElement('option'));
  o.value = value;
  o.textContent = text;
  return o;
}

function fillForm() {
  const acct = $('account');
  const keep = acct.value;
  acct.replaceChildren(
    ...accounts
      .filter((a) => !a.closed && !a.deleted)
      .map((a) => option(a.id, `${a.name}${a.on_budget ? '' : ' (tracking)'}`)),
  );
  if (keep) acct.value = keep;
  const cat = $('category');
  const keepCat = cat.value;
  /** @type {HTMLElement[]} */
  const nodes = [option('', 'Uncategorized')];
  const cats = (month?.categories ?? []).filter(
    (c) => !c.hidden && !c.deleted && (shown(c) || /^Inflow/u.test(String(c.name))),
  );
  let group = null;
  let og = null;
  for (const c of cats) {
    if (c.category_group_name !== group) {
      group = c.category_group_name;
      og = document.createElement('optgroup');
      og.label = group === 'Internal Master Category' ? 'Income' : String(group ?? 'Other');
      nodes.push(og);
    }
    og.append(option(c.id, c.name));
  }
  cat.replaceChildren(...nodes);
  if (keepCat) cat.value = keepCat;
  if (!$('date').value) $('date').value = today();
}

function drawChart(months) {
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const list = months
    .filter((m) => !m.deleted && typeof m.month === 'string' && m.month.slice(0, 7) <= current)
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .slice(-6);
  const top = Math.max(1, ...list.map((m) => Math.max(-(m.activity ?? 0), 0)));
  const w = 120 / Math.max(list.length, 1);
  $('chart').replaceChildren(
    ...list.map((m, i) => {
      const spent = Math.max(-(m.activity ?? 0), 0);
      const h = Math.max((spent / top) * 38, 1);
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('class', `bar${m.month.slice(0, 7) === current ? ' now' : ''}`);
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (40 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${MONTH.format(new Date(`${m.month}T00:00:00Z`))}: spent ${fmt(spent)}`;
      rect.append(title);
      return rect;
    }),
  );
  $('monthLabels').replaceChildren(
    ...list.map((m) => el('span', '', SHORT.format(new Date(`${m.month}T00:00:00Z`)))),
  );
}

function drawHeader() {
  if (!month) return;
  $('rta').textContent = money(month, 'to_be_budgeted');
  $('rtaBox').classList.toggle('negative', (month.to_be_budgeted ?? 0) < 0);
  $('monthName').textContent = month.month
    ? `Spent in ${MONTH.format(new Date(`${month.month}T00:00:00Z`))}`
    : 'Spent this month';
  $('spent').textContent = fmt(Math.max(-(month.activity ?? 0), 0));
  $('age').textContent = Number.isFinite(month.age_of_money) ? `${month.age_of_money} days` : '–';
}

function show() {
  for (const b of $$('[data-view]'))
    b.setAttribute('aria-selected', String(b.dataset.view === view));
  $('budget').hidden = view !== 'Budget';
  $('accounts').hidden = view !== 'Accounts';
  $('add').hidden = view !== 'Add';
  drawHeader();
  drawBudget();
  drawAccounts();
  fillForm();
}

async function load() {
  const asked = plan;
  try {
    if (settings?.at !== today()) {
      const s = await call('/settings');
      settings = { at: today(), format: s?.settings?.currency_format ?? null };
      await dash.storage.set(`settings:${asked}`, settings);
    }
    const [m, a] = await Promise.all([call('/months/current'), call('/accounts')]);
    if (asked !== plan) return;
    month = m.month ?? null;
    accounts = Array.isArray(a.accounts) ? a.accounts : [];
    show();
    if (Date.now() - monthsAt > 3_590_000) {
      const all = await call('/months');
      monthsAt = Date.now();
      drawChart(Array.isArray(all.months) ? all.months : []);
    }
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`Updated ${now}`);
  } catch (err) {
    if (asked !== plan) return;
    say(err.code ? dashText(err.code) : err.message || 'Could not read the budget', true);
  }
}

async function save(event) {
  event.preventDefault();
  const result = $('result');
  const value = Number($('amount').value);
  if (!$('account').value) return void (result.textContent = 'Pick an account first');
  if (!Number.isFinite(value) || value <= 0)
    return void (result.textContent = 'Enter an amount above zero');
  const digits = Number.isInteger(settings?.format?.decimal_digits)
    ? settings.format.decimal_digits
    : 2;
  const milli =
    Math.round(value * 10 ** digits) * 10 ** (3 - digits) * ($('flow').value === 'out' ? -1 : 1);
  const transaction = {
    account_id: $('account').value,
    date: $('date').value || today(),
    amount: milli,
    payee_name: $('payee').value.trim() || null,
    category_id: $('category').value || null,
    memo: $('memo').value.trim() || null,
    cleared: 'uncleared',
    approved: true,
  };
  $('save').disabled = true;
  result.className = 'result';
  result.textContent = 'Saving…';
  try {
    await call('/transactions', {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ transaction }),
    });
    result.textContent = `Added ${fmt(milli)}${transaction.payee_name ? ` to ${transaction.payee_name}` : ''} on ${transaction.date}.`;
    $('amount').value = '';
    $('memo').value = '';
    await load();
  } catch (err) {
    result.className = 'result error';
    result.textContent = err.code
      ? dashText(err.code)
      : err.message || 'Could not add the transaction';
  } finally {
    $('save').disabled = false;
  }
}

for (const b of $$('[data-view]'))
  b.addEventListener('click', () => {
    view = b.dataset.view;
    show();
  });
for (const b of $$('[data-filter]'))
  b.addEventListener('click', () => {
    filter = b.dataset.filter;
    drawBudget();
  });
$('form').addEventListener('submit', (e) => void save(e));

function setProps(props) {
  const id = String(props.plan ?? '').trim();
  plan = /^[A-Za-z0-9-]{1,64}$/u.test(id) ? id : 'last-used';
  view = ['Budget', 'Accounts', 'Add'].includes(String(props.view)) ? String(props.view) : 'Budget';
}

setProps(dash.props);
show();
void dash.storage
  .get(`settings:${plan}`)
  .catch(() => undefined)
  .then((s) => {
    settings = /** @type {any} */ (s) ?? null;
    dash.refresh(600, load);
  });
dash.onProps((props) => {
  setProps(props);
  settings = null;
  monthsAt = 0;
  void load();
});
