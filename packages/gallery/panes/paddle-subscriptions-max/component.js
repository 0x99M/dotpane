// Paddle subscriptions in depth every 30 minutes: MRR and count by plan, past-due customers,
// renewals due in 30 days and subscriptions cancelled this month, with customer emails.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.PADDLE_KEY}}' };
const API = 'https://api.paddle.com/';
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
const TABS = ['plans', 'due', 'next', 'churn'];
let tab = 'plans';
let view = null;

class Answer extends Error {}

function money(amount, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${String(Math.round(amount))} ${currency}`;
  }
}

const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Paddle answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its permissions' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function all(status, maxPages) {
  const subs = [];
  let next = `${API}subscriptions?status=${status}&per_page=200`;
  for (let page = 0; next && page < maxPages; page += 1) {
    const body = await get(next);
    subs.push(...(Array.isArray(body?.data) ? body.data : []));
    next = body?.meta?.pagination?.has_more ? String(body.meta.pagination.next ?? '') : '';
    if (!next.startsWith(API)) next = '';
  }
  return { subs, partial: next !== '' };
}

const items = (s) =>
  (s.items ?? []).filter((i) => i.recurring !== false && i.status !== 'inactive');
const amountOf = (s) =>
  items(s).reduce(
    (sum, i) => sum + (Number(i.price?.unit_price?.amount) || 0) * (Number(i.quantity) || 1),
    0,
  );
function monthlyOf(s) {
  return items(s).reduce((sum, i) => {
    const cycle = i.price?.billing_cycle ?? s.billing_cycle ?? {};
    const factor = (MONTHLY[cycle.interval] ?? 0) / (Number(cycle.frequency) || 1);
    return sum + (Number(i.price?.unit_price?.amount) || 0) * (Number(i.quantity) || 1) * factor;
  }, 0);
}
const planOf = (s) =>
  items(s)
    .map((i) => i.product?.name || i.price?.name)
    .filter(Boolean)
    .join(' + ') || 'Subscription';

async function load() {
  try {
    const active = await all('active', 5);
    const due = await all('past_due', 1);
    const canceled = await all('canceled', 3);
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const churned = canceled.subs.filter((s) => Date.parse(s.canceled_at) >= monthStart);
    const renewing = active.subs
      .filter(
        (s) => !s.scheduled_change && Date.parse(s.next_billed_at) - Date.now() < 30 * 86_400_000,
      )
      .sort((a, b) => Date.parse(a.next_billed_at) - Date.parse(b.next_billed_at));
    const ids = [
      ...new Set([...due.subs, ...churned, ...renewing.slice(0, 20)].map((s) => s.customer_id)),
    ]
      .filter((id) => /^ctm_[a-z0-9]+$/u.test(String(id)))
      .slice(0, 50);
    const emails = new Map();
    if (ids.length) {
      const body = await get(`${API}customers?id=${ids.join(',')}&per_page=${String(ids.length)}`);
      for (const c of Array.isArray(body?.data) ? body.data : [])
        emails.set(c.id, c.email || c.name);
    }
    view = {
      active,
      due,
      churned,
      renewing,
      emails,
      partial: canceled.partial,
    };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Paddle (${String(err?.code ?? 'error')}).`;
  }
}

function row(main, amount, meta) {
  const li = document.createElement('li');
  for (const [cls, text] of [
    ['main', main],
    ['amount', amount],
    ['meta', meta],
  ]) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    li.append(span);
  }
  return li;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  if (!view) return;
  const { active, due, churned, renewing, emails } = view;
  const counts = new Map();
  for (const s of active.subs) counts.set(s.currency_code, (counts.get(s.currency_code) ?? 0) + 1);
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  const mine = (list) => list.filter((s) => s.currency_code === currency);
  const plus = active.partial ? '+' : '';
  $('mrr').textContent = `${money(
    mine(active.subs).reduce((sum, s) => sum + monthlyOf(s), 0),
    currency,
  )}${plus}`;
  $('active').textContent = `${String(active.subs.length)}${plus}`;
  $('renewing').textContent = money(
    mine(renewing).reduce((sum, s) => sum + amountOf(s), 0),
    currency,
  );
  $('churned').textContent = churned.length
    ? `${String(churned.length)}${view.partial ? '+' : ''} · −${money(
        mine(churned).reduce((sum, s) => sum + monthlyOf(s), 0),
        currency,
      )}`
    : '0';
  $('currency').textContent =
    counts.size > 1 ? `${currency} only · ${String(counts.size - 1)} more currencies` : currency;
  $('tab-due').textContent = `Past due · ${String(due.subs.length)}`;
  const who = (s) => emails.get(s.customer_id) || String(s.customer_id ?? 'Customer');

  let rows;
  let empty;
  if (tab === 'plans') {
    const plans = new Map();
    for (const s of mine(active.subs)) {
      const p = plans.get(planOf(s)) ?? { n: 0, mrr: 0 };
      p.n += 1;
      p.mrr += monthlyOf(s);
      plans.set(planOf(s), p);
    }
    rows = [...plans]
      .sort((a, b) => b[1].mrr - a[1].mrr)
      .map(([name, p]) => row(name, `${money(p.mrr, currency)} / mo`, `${String(p.n)} active`));
    empty = 'No active subscriptions.';
  } else if (tab === 'due') {
    rows = due.subs.map((s) =>
      row(
        who(s),
        money(amountOf(s), String(s.currency_code || currency)),
        `${planOf(s)} · unpaid since ${day(Date.parse(s.current_billing_period?.starts_at ?? s.updated_at))}`,
      ),
    );
    empty = 'Nobody is past due.';
  } else if (tab === 'next') {
    rows = renewing.map((s) =>
      row(
        who(s),
        money(amountOf(s), String(s.currency_code || currency)),
        `${planOf(s)} · ${day(Date.parse(s.next_billed_at))}`,
      ),
    );
    empty = 'Nothing renews in the next 30 days.';
  } else {
    rows = churned.map((s) =>
      row(
        who(s),
        `−${money(monthlyOf(s), String(s.currency_code || currency))} / mo`,
        `${planOf(s)} · cancelled ${day(Date.parse(s.canceled_at))}`,
      ),
    );
    empty = 'Nobody churned this month.';
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = empty;
    rows = [li];
  }
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  $('list').replaceChildren(...rows);
  note.textContent = `Before tax and discounts · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(1800, load);
